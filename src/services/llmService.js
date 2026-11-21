/**
 * 🚀 통합 LLM 추론기 및 브라우저/Node 하이브리드 에이전트 런타임
 * 
 * - Google Gemini 멀티 모델 체인 (flash-lite -> 3.5-flash-lite -> 3.7-flash -> flash-latest)
 * - Upstage Solar Pro 보조 엔진 및 aiEngine 설정 기반 지능형 라우팅
 * - HTTP 429/403 대응 60초 서킷 브레이커 (메모리 쿨다운)
 * - AbortController 타임아웃 및 외부 signal 결합기
 * - 통합 JSON Action Envelope 파서 (Gemini 및 Upstage 공통 규격)
 * - L3 (풀 에이전트 + Critic) -> L2 (8초 지연/쿼터 Critic 생략) -> L1 (결정론적 Fallback) 상태 그래프
 */

// 서킷 브레이커 인메모리 상태 맵 (key -> { trippedUntil, statusCode, reason })
const circuitBreakers = new Map();

/**
 * 서킷 브레이커 트리거
 */
function tripCircuit(key, statusCode, reason) {
  const coolDownMs = 60000; // 60초 쿨다운
  circuitBreakers.set(key, {
    trippedUntil: Date.now() + coolDownMs,
    statusCode,
    reason: String(reason || 'Circuit breaker tripped')
  });
}

/**
 * 서킷 브레이커 상태 확인
 */
function isCircuitTripped(key) {
  const record = circuitBreakers.get(key);
  if (!record) return false;
  if (Date.now() < record.trippedUntil) {
    return true;
  }
  circuitBreakers.delete(key);
  return false;
}

/**
 * 현재 활성화된 서킷 브레이커 상태 조회
 */
export function getCircuitStatus() {
  const now = Date.now();
  const status = {};
  for (const [key, val] of circuitBreakers.entries()) {
    if (val.trippedUntil > now) {
      status[key] = {
        tripped: true,
        remainingMs: val.trippedUntil - now,
        statusCode: val.statusCode,
        reason: val.reason
      };
    } else {
      circuitBreakers.delete(key);
    }
  }
  return status;
}

/**
 * 서킷 브레이커 강제 초기화
 */
export function resetCircuitBreakers() {
  circuitBreakers.clear();
}

/**
 * AbortController 타임아웃 및 외부 signal 결합기
 */
function createTimeoutCombinator(timeoutMs = 12000, externalSignal = null) {
  const controller = new AbortController();
  let timerId = null;

  if (timeoutMs && timeoutMs > 0) {
    timerId = setTimeout(() => {
      controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  }

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason || new Error('External signal cancelled request'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const cleanup = () => {
    if (timerId) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

/**
 * Google Gemini 개별 모델 호출
 */
async function callSingleGeminiModel({
  modelName,
  apiKey,
  fullPrompt,
  responseFormatJson,
  geminiSchema,
  timeoutMs,
  signal
}) {
  const circuitKey = `gemini:${modelName}`;
  if (isCircuitTripped(circuitKey) || isCircuitTripped('gemini:provider')) {
    return { success: false, text: null, skipped: true, errorReason: 'CIRCUIT_TRIPPED' };
  }

  const bodies = [];
  if (responseFormatJson) {
    if (geminiSchema) {
      bodies.push({
        contents: [{ parts: [{ text: fullPrompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.35, responseSchema: geminiSchema }
      });
    }
    bodies.push({
      contents: [{ parts: [{ text: fullPrompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.35 }
    });
  } else {
    bodies.push({ contents: [{ parts: [{ text: fullPrompt }] }] });
  }

  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

  for (const bodyPayload of bodies) {
    const { signal: combinedSignal, cleanup } = createTimeoutCombinator(timeoutMs, signal);
    try {
      const res = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
        signal: combinedSignal
      });

      if (res.ok) {
        const data = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text && text.trim().length > 0) {
          return { success: true, text, engine: `Google Gemini (${modelName})` };
        }
      } else if (res.status === 429 || res.status === 403) {
        tripCircuit(circuitKey, res.status, res.status === 429 ? 'Rate limit (429)' : 'Forbidden (403)');
        if (res.status === 403) {
          tripCircuit('gemini:provider', 403, 'Gemini API key rejected (403)');
        }
        return { success: false, text: null, errorReason: `HTTP_${res.status}` };
      } else if (res.status === 503) {
        await new Promise(r => setTimeout(r, 1200));
      } else {
        console.warn(`Gemini model ${modelName} returned status ${res.status}`);
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        return { success: false, text: null, errorReason: 'TIMEOUT_OR_ABORTED' };
      }
      console.warn(`Gemini model ${modelName} network exception:`, err);
    } finally {
      cleanup();
    }
  }

  return { success: false, text: null, errorReason: 'MODEL_CHAIN_EXHAUSTED' };
}

/**
 * Upstage Solar Pro 호출
 */
async function callUpstageSolarPro({
  apiKey,
  systemPrompt,
  userPrompt,
  responseFormatJson,
  timeoutMs,
  signal
}) {
  const circuitKey = 'upstage:solar-pro';
  if (isCircuitTripped(circuitKey) || isCircuitTripped('upstage:provider')) {
    return { success: false, text: null, errorReason: 'CIRCUIT_TRIPPED' };
  }

  const { signal: combinedSignal, cleanup } = createTimeoutCombinator(timeoutMs, signal);
  try {
    const upstageUrl = 'https://api.upstage.ai/v1/solar/chat/completions';
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: userPrompt });

    const bodyPayload = {
      model: 'solar-pro',
      messages,
      temperature: 0.3
    };
    if (responseFormatJson) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    const res = await fetch(upstageUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(bodyPayload),
      signal: combinedSignal
    });

    if (res.ok) {
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content;
      if (text) {
        return { success: true, text, engine: 'Upstage Solar Pro' };
      }
    } else if (res.status === 429 || res.status === 403) {
      tripCircuit(circuitKey, res.status, res.status === 429 ? 'Rate limit (429)' : 'Forbidden (403)');
      tripCircuit('upstage:provider', res.status, 'Upstage API key rejected or quota limit');
      return { success: false, text: null, errorReason: `HTTP_${res.status}` };
    } else {
      console.warn(`Upstage returned status ${res.status}`);
      return { success: false, text: null, errorReason: `HTTP_${res.status}` };
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      return { success: false, text: null, errorReason: 'TIMEOUT_OR_ABORTED' };
    }
    console.warn('Upstage Solar call failed:', err);
    return { success: false, text: null, errorReason: err.message };
  } finally {
    cleanup();
  }

  return { success: false, text: null, errorReason: 'UPSTAGE_EMPTY_RESPONSE' };
}

/**
 * 1. 통합 LLM 호출 인터페이스
 * 
 * - aiEngine === 'upstage': Upstage Solar Pro 우선 -> 실패 시 Gemini 체인 폴백
 * - aiEngine === 'gemini': Gemini 모델 체인 우선 -> 실패 시 Upstage Solar Pro 폴백
 * - HTTP 429/403 발생 시 60초간 해당 모델 서킷 차단
 * - 반환 규격: { success, text, engine, errorReason? }
 */
export async function callUnifiedLlm({
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini',
  systemPrompt = '',
  userPrompt = '',
  responseFormatJson = false,
  geminiSchema = null,
  timeoutMs = 12000,
  signal = null
}) {
  // 브라우저 localStorage 연동 방어 코드
  const gKey = (
    customApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('gemini_api_key') : '') ||
    ''
  ).trim();

  const uKey = (
    upstageApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('upstage_api_key') : '') ||
    ''
  ).trim();

  const geminiModels = [
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-3.7-flash',
    'gemini-flash-latest'
  ];
  const fullPrompt = systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt;

  // 실행 엔진 순서 결정
  const preferUpstage = String(aiEngine || '').toLowerCase() === 'upstage';

  // Upstage 시도 함수
  const tryUpstage = async () => {
    if (!uKey) return { success: false, text: null, errorReason: 'NO_UPSTAGE_KEY' };
    return await callUpstageSolarPro({
      apiKey: uKey,
      systemPrompt,
      userPrompt,
      responseFormatJson,
      timeoutMs,
      signal
    });
  };

  // Gemini 체인 시도 함수
  const tryGemini = async () => {
    if (!gKey) return { success: false, text: null, errorReason: 'NO_GEMINI_KEY' };
    for (const modelName of geminiModels) {
      const result = await callSingleGeminiModel({
        modelName,
        apiKey: gKey,
        fullPrompt,
        responseFormatJson,
        geminiSchema,
        timeoutMs,
        signal
      });
      if (result.success) return result;
    }
    return { success: false, text: null, errorReason: 'ALL_GEMINI_MODELS_FAILED' };
  };

  if (preferUpstage) {
    // 1순위: Upstage Solar Pro
    const uResult = await tryUpstage();
    if (uResult.success) return uResult;

    // 2순위: Google Gemini 체인 폴백
    const gResult = await tryGemini();
    if (gResult.success) return gResult;

    return {
      success: false,
      text: null,
      engine: null,
      errorReason: `Upstage(${uResult.errorReason}) -> Gemini(${gResult.errorReason}) failed`
    };
  } else {
    // 1순위: Google Gemini 체인
    const gResult = await tryGemini();
    if (gResult.success) return gResult;

    // 2순위: Upstage Solar Pro 폴백
    const uResult = await tryUpstage();
    if (uResult.success) return uResult;

    return {
      success: false,
      text: null,
      engine: null,
      errorReason: `Gemini(${gResult.errorReason}) -> Upstage(${uResult.errorReason}) failed`
    };
  }
}

/**
 * 2. 통합 JSON Action Envelope 파서
 * 
 * Gemini 및 Upstage의 다양한 JSON 응답 구조를 단일 정규 규격으로 정제합니다.
 * 규격: { thought?, action, toolName?, args?, finalAnswer? }
 */
export function parseActionEnvelope(rawText) {
  if (!rawText) {
    return {
      thought: '',
      action: 'final_answer',
      toolName: null,
      args: {},
      finalAnswer: null
    };
  }

  let obj = null;

  if (typeof rawText === 'object') {
    obj = rawText;
  } else if (typeof rawText === 'string') {
    let cleaned = rawText.trim();
    // 마크다운 코드블록 제거
    if (cleaned.startsWith('```json')) {
      cleaned = cleaned.replace(/^```json\s*/i, '').replace(/\s*```$/i, '').trim();
    } else if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```\s*/, '').replace(/\s*```$/, '').trim();
    }

    try {
      obj = JSON.parse(cleaned);
    } catch {
      // 본문 내 { ... } 추출 시도
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          obj = JSON.parse(match[0]);
        } catch {
          obj = null;
        }
      }
    }

    if (!obj) {
      return {
        thought: '',
        action: 'final_answer',
        toolName: null,
        args: {},
        finalAnswer: rawText
      };
    }
  }

  // 필드 정규화
  const thought = String(obj.thought || obj.reasoning || obj.explanation || '').trim();
  const toolName = obj.toolName || obj.toolCall?.name || obj.tool || obj.function || null;
  const args = obj.args || obj.toolCall?.args || obj.arguments || obj.parameters || {};

  let action = String(obj.action || '').toLowerCase().trim();
  if (!action) {
    if (toolName) {
      action = 'tool_call';
    } else if (obj.finalAnswer !== undefined || obj.finalOutput !== undefined || obj.answer !== undefined) {
      action = 'final_answer';
    } else {
      action = 'final_answer';
    }
  } else if (action === 'tool' || action === 'toolcall') {
    action = 'tool_call';
  } else if (action === 'final' || action === 'answer') {
    action = 'final_answer';
  }

  const finalAnswer =
    obj.finalAnswer !== undefined
      ? obj.finalAnswer
      : obj.finalOutput !== undefined
      ? obj.finalOutput
      : obj.answer !== undefined
      ? obj.answer
      : action === 'final_answer'
      ? obj
      : null;

  return {
    thought,
    action,
    toolName: action === 'tool_call' ? toolName : null,
    args: action === 'tool_call' ? args : {},
    finalAnswer
  };
}

/**
 * 3. 클라이언트/브라우저 유한 상태 에이전트 루프
 * 
 * - 단계: PLAN -> ACT -> OBSERVE -> CRITIC -> FINAL (최대 maxSteps 단계)
 * - 우아한 성능 저하:
 *   * L3: 키 유효 + Critic 통과
 *   * L2: 8초 초과 지연 또는 쿼터 경고 시 LLM Critic 생략 및 결정론 검증 유지
 *   * L1: API 키 없음 또는 모델 체인 전체 실패 시 fallbackFn 결정론적 실행
 * - 반환: { success, result, trace, degradationLevel, error }
 */
export async function runAgentLoop({
  goal = '',
  context = {},
  tools = {},
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini',
  maxSteps = 4,
  timeoutMs = 12000,
  enableCritic = true,
  criticFn = null,
  fallbackFn = null,
  onStep = null
}) {
  const trace = [];
  let degradationLevel = 'L3';

  const gKey = (
    customApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('gemini_api_key') : '') ||
    ''
  ).trim();

  const uKey = (
    upstageApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('upstage_api_key') : '') ||
    ''
  ).trim();

  // 1. API 키 부재 시 즉시 L1 Fallback 가동
  if (!gKey && !uKey) {
    degradationLevel = 'L1';
    if (typeof fallbackFn === 'function') {
      try {
        const fallbackRes = await fallbackFn({ goal, context, reason: 'NO_API_KEYS' });
        trace.push({
          step: 0,
          phase: 'FALLBACK_L1',
          detail: 'API 키 미등록 환경으로 결정론적 오프라인 폴백을 실행했습니다.'
        });
        return {
          success: true,
          result: fallbackRes,
          trace,
          degradationLevel: 'L1',
          error: null
        };
      } catch (fbErr) {
        return {
          success: false,
          result: null,
          trace,
          degradationLevel: 'L1',
          error: fbErr.message
        };
      }
    }

    return {
      success: false,
      result: null,
      trace,
      degradationLevel: 'L1',
      error: 'AI API 키가 설정되지 않았으며 결정론적 폴백 함수가 제공되지 않았습니다.'
    };
  }

  // 2. 도구 목록 선언
  const toolNames = Object.keys(tools);
  const toolPromptDesc = toolNames.length > 0
    ? `사용 가능한 도구: [${toolNames.join(', ')}]`
    : '별도 도구 없음 (직접 final_answer 반환 권장)';

  let step = 0;
  let currentCriticFeedback = '';

  while (step < maxSteps) {
    step++;

    const systemPrompt = `당신은 대한민국 고등학교 수능/내신 영어듣기 및 학교생활기록부 교과세특 전문 에이전트입니다.
반드시 아래 JSON Action Envelope 형식으로만 응답해야 합니다.
{
  "thought": "현재 상황 분석 및 다음 단계 계획",
  "action": "tool_call" 또는 "final_answer",
  "toolName": "도구명 (action이 tool_call인 경우)",
  "args": { "인자명": "값" },
  "finalAnswer": "최종 완성 결과물 (action이 final_answer인 경우)"
}
${toolPromptDesc}`;

    const userPrompt = `[목표 (Goal)]
${goal}

[맥락 데이터 (Context)]
${JSON.stringify(context, null, 2)}

[현재 단계 (Step)]
${step} / ${maxSteps}

${currentCriticFeedback ? `[이전 검증 비평 (Critic Feedback)]\n${currentCriticFeedback}\n위 지적 사항을 반영해 반드시 보완된 결과물을 도출하세요.\n` : ''}
${trace.length > 0 ? `[이전 수행 기록]\n${JSON.stringify(trace.slice(-3), null, 2)}` : ''}`;

    const stepStart = Date.now();
    const llmRes = await callUnifiedLlm({
      customApiKey: gKey,
      upstageApiKey: uKey,
      aiEngine,
      systemPrompt,
      userPrompt,
      responseFormatJson: true,
      timeoutMs
    });
    const stepDuration = Date.now() - stepStart;

    // 지연 시간 8초 초과 시 L2 성능 저하 전환
    if (stepDuration > 8000) {
      degradationLevel = 'L2';
    }

    // LLM 호출 실패 처리
    if (!llmRes.success) {
      trace.push({
        step,
        phase: 'ACT_ERROR',
        error: llmRes.errorReason,
        durationMs: stepDuration
      });

      // 전체 API 장애 시 Fallback으로 우아한 복구
      if (typeof fallbackFn === 'function') {
        const fallbackRes = await fallbackFn({ goal, context, error: llmRes.errorReason, trace });
        return {
          success: true,
          result: fallbackRes,
          trace,
          degradationLevel: 'L1',
          error: `API 장애 발생(${llmRes.errorReason})으로 결정론적 폴백을 실행했습니다.`
        };
      }

      return {
        success: false,
        result: null,
        trace,
        degradationLevel,
        error: llmRes.errorReason
      };
    }

    // Action Envelope 파싱
    const envelope = parseActionEnvelope(llmRes.text);
    if (typeof onStep === 'function') {
      try {
        onStep({ step, phase: 'ACT', envelope, engine: llmRes.engine, durationMs: stepDuration });
      } catch (cbErr) {
        console.warn('onStep callback error:', cbErr);
      }
    }

    // 1) 도구 호출 단계
    if (envelope.action === 'tool_call') {
      const toolHandler = tools[envelope.toolName];
      if (typeof toolHandler === 'function') {
        const toolStart = Date.now();
        let observation = null;
        try {
          observation = await toolHandler(envelope.args, { goal, context, trace });
        } catch (tErr) {
          observation = { error: tErr.message };
        }
        const toolDuration = Date.now() - toolStart;

        trace.push({
          step,
          phase: 'OBSERVE',
          thought: envelope.thought,
          toolName: envelope.toolName,
          args: envelope.args,
          observation,
          durationMs: stepDuration + toolDuration
        });
        continue;
      } else {
        trace.push({
          step,
          phase: 'OBSERVE',
          thought: envelope.thought,
          toolName: envelope.toolName,
          error: `지정된 도구 '${envelope.toolName}'을(를) 찾을 수 없습니다.`
        });
        continue;
      }
    }

    // 2) 최종 완성 결과물 (final_answer) 단계
    if (envelope.action === 'final_answer') {
      trace.push({
        step,
        phase: 'FINAL',
        thought: envelope.thought,
        finalAnswer: envelope.finalAnswer,
        durationMs: stepDuration
      });

      // Critic 검증 단계 (L3 상태이고 검증 함수가 활성화된 경우)
      if (enableCritic && degradationLevel === 'L3' && typeof criticFn === 'function') {
        const criticStart = Date.now();
        let criticEval = null;
        try {
          criticEval = await criticFn(envelope.finalAnswer, { goal, context, trace });
        } catch (cErr) {
          criticEval = { passed: false, errors: [cErr.message] };
        }
        const criticDuration = Date.now() - criticStart;

        if (criticEval?.passed) {
          trace.push({
            step,
            phase: 'CRITIC',
            status: 'PASS',
            criticDurationMs: criticDuration
          });
          return {
            success: true,
            result: envelope.finalAnswer,
            trace,
            degradationLevel: 'L3',
            error: null
          };
        } else {
          const errors = criticEval?.errors || ['Critic validation failed'];
          const feedback = criticEval?.feedback || errors.join('\n');
          trace.push({
            step,
            phase: 'CRITIC',
            status: 'FAIL',
            errors,
            feedback,
            criticDurationMs: criticDuration
          });

          // 최대 단계 도달 시 결정론적 Fallback 또는 L2 복구
          if (step >= maxSteps) {
            if (typeof fallbackFn === 'function') {
              const fallbackRes = await fallbackFn({
                goal,
                context,
                draft: envelope.finalAnswer,
                criticEval
              });
              return {
                success: true,
                result: fallbackRes,
                trace,
                degradationLevel: 'L2',
                error: 'Critic 검증 재시도 한도 초과로 안정된 폴백 결과물을 반환했습니다.'
              };
            }
            return {
              success: false,
              result: envelope.finalAnswer,
              trace,
              degradationLevel: 'L3',
              error: `Critic 검증 미통과: ${errors.join(', ')}`
            };
          }

          // 다음 단계에 비평 피드백 주입하여 자가 수정 유도
          currentCriticFeedback = feedback;
          continue;
        }
      }

      // Critic 생략 모드 (L2 지연 저하 또는 Critic 미사용)
      return {
        success: true,
        result: envelope.finalAnswer,
        trace,
        degradationLevel,
        error: null
      };
    }
  }

  // maxSteps 초과 시
  if (typeof fallbackFn === 'function') {
    const fallbackRes = await fallbackFn({ goal, context, trace, reason: 'MAX_STEPS_EXCEEDED' });
    return {
      success: true,
      result: fallbackRes,
      trace,
      degradationLevel: 'L1',
      error: '최대 루프 단계를 초과하여 안전한 폴백을 실행했습니다.'
    };
  }

  return {
    success: false,
    result: null,
    trace,
    degradationLevel,
    error: `에이전트 루프가 최대 ${maxSteps}단계를 초과했습니다.`
  };
}
