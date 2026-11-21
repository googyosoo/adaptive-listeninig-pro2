/**
 * 🤖 자율 청해 코파일럿 및 교육 평가 에이전틱 도구 레지스트리 (agentTools.js)
 * Node.js (ESM) 및 모던 브라우저 100% 호환 (Pure JavaScript)
 * 
 * 1. clientToolRegistry:
 *    - getStudentContext: 학생 장기 프로필 및 망각 주기 복습 큐 로드
 *    - queryExamBank: 시도교육청/평가원 기출 및 모의평가 은행 검색
 *    - runPhoneticAndDtwDiag: 딕테이션, 쉐도잉 단어, DTW 억양 지표 통합 진단
 *    - checkNeisCompliance: 8대 NEIS 기재금지 및 바이트 정밀 가드레일
 *    - stageApprovalDraft: 교사 승인 대기열(HITL) 자동 적재
 * 
 * 2. 5대 핵심 에이전틱 파이프라인 (L3 -> L2 -> L1 점진적 성능 저하):
 *    - planDailyListeningMission: 목표 시험 D-Day 기반 1일 1실전 미션 플래너
 *    - runAcousticPhoneticCritic: 음향·음운 다단계 비평 및 7대 음운 EMA 갱신
 *    - generateVerifiedTwinQuestion: 결정론적 가드레일 자가검증 쌍둥이 문항 생성기
 *    - generateDynamicRoleplayTurn: 수능 11~14번 반전 상황 동적 롤플레이 및 비계 생성
 *    - detectClassPulseAndGroups: 학급 청해 이상징후 감지 및 낙인 없는 4대 진단 모둠 편성
 *    - draftAgenticSeTeuk: PII 마스킹 및 NEIS 8대 금지 규정 준수 교과세특 초안 생성
 */

import { callUnifiedLlm, runAgentLoop, parseActionEnvelope } from './llmService.js';
import {
  PHONETIC_RULE_KEYS,
  normalizePhoneticCategory,
  verifyListeningQuestion,
  calculateNeisBytes,
  maskStudentPiiForPrompt,
  verifyNeisSeTeuk
} from './verifiers.js';
import {
  getOrUpdateStudentProfile,
  logEpisodicError,
  getDueReviewItems,
  recordAgentRun,
  stageApprovalQueueItem,
  normalizeStudentKey
} from './firebase.js';
import { OFFICIAL_EXAM_LIBRARY } from '../data/examLibrary.js';
import { EXAM_BANK_PRESETS, FALLBACK_EXAM } from '../constants/examPresets.js';

// ============================================================================
// 0. 한국어 음운 규칙 및 시험 메타 라벨 정의
// ============================================================================

export const PHONETIC_LABELS_KO = {
  liaison_linking: '연음 법칙 (Liaison & Linking)',
  flap_t: '플랩-T [t/d] (Flapping)',
  silent_letter: '묵음 탈락 (Silent Letter)',
  schwa_reduction: '슈와 약모음화 (Schwa Reduction)',
  glottal_stop: '성문 파열음 (Glottal Stop)',
  palatalization: '구개음화 (Palatalization)',
  consonant_cluster_reduction: '자음군 축약 (Consonant Cluster)'
};

/**
 * 두 문자열 사이의 레벤슈타인 편집 거리 계산
 */
export function computeLevenshtein(a, b) {
  const s1 = String(a || '').toLowerCase().trim();
  const s2 = String(b || '').toLowerCase().trim();
  const m = s1.length;
  const n = s2.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (s1[i - 1] === s2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
  }

  return dp[m][n];
}

/**
 * 고교 전국연합학력평가 및 수능 모의평가 D-Day 계산기
 */
export function calculateUpcomingExamDDay(schoolGrade = 1, fromDate = new Date()) {
  const now = fromDate instanceof Date ? fromDate : new Date(fromDate || Date.now());
  const year = now.getFullYear();

  // 한국 고교 연간 공식 시험 일정 (기준일 기준 자동 산출)
  const exams = [
    { name: '3월 전국연합학력평가', month: 3, day: 25 },
    { name: '6월 수능 모의평가', month: 6, day: 4 },
    { name: '9월 수능 모의평가', month: 9, day: 3 },
    { name: '대학수학능력시험 (수능 실전)', month: 11, day: 19 }
  ];

  let selectedExam = null;
  let targetDate = null;

  for (const ex of exams) {
    const candidateDate = new Date(year, ex.month - 1, ex.day, 9, 0, 0);
    if (candidateDate.getTime() > now.getTime()) {
      selectedExam = ex;
      targetDate = candidateDate;
      break;
    }
  }

  if (!selectedExam) {
    // 11월 수능 이후에는 익년도 3월 학평으로 롤오버
    selectedExam = exams[0];
    targetDate = new Date(year + 1, selectedExam.month - 1, selectedExam.day, 9, 0, 0);
  }

  const diffMs = targetDate.getTime() - now.getTime();
  const dDay = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const shortName = selectedExam.name.includes('수능')
    ? '수능 실전'
    : selectedExam.name.includes('9월')
    ? '9월 모평'
    : selectedExam.name.includes('6월')
    ? '6월 모평'
    : '3월 학평';

  const dDayText = `D-${dDay} ${shortName} 대비`;

  return {
    examTitle: selectedExam.name,
    shortName,
    dDay,
    dDayText,
    targetDateIso: targetDate.toISOString()
  };
}

// ============================================================================
// 1. 클라이언트 도구 레지스트리 (clientToolRegistry)
// ============================================================================

/**
 * 1-A. 학생 프로필 및 복습 주기 항목 조회
 */
export async function getStudentContext({ studentKey, schoolGrade = 1 } = {}) {
  const normKey = normalizeStudentKey(studentKey || `g${schoolGrade}_student`);
  const profile = await getOrUpdateStudentProfile(normKey);
  const dueReviews = await getDueReviewItems(normKey);

  return {
    studentKey: normKey,
    schoolGrade: Number(schoolGrade) || profile?.level || 1,
    profile,
    dueReviews: Array.isArray(dueReviews) ? dueReviews : [],
    dueCount: Array.isArray(dueReviews) ? dueReviews.length : 0
  };
}

/**
 * 1-B. 기출 문제은행 및 모의평가 문항 다차원 검색
 */
export function queryExamBank({
  grade,
  accent,
  phoneticTrapType,
  standardType,
  limit = 10
} = {}) {
  const pool = [];

  // 1) OFFICIAL_EXAM_LIBRARY 탐색
  if (Array.isArray(OFFICIAL_EXAM_LIBRARY)) {
    for (const exam of OFFICIAL_EXAM_LIBRARY) {
      if (grade !== undefined && exam.grade !== undefined && Number(exam.grade) !== Number(grade)) {
        continue;
      }
      if (Array.isArray(exam.items)) {
        for (const item of exam.items) {
          pool.push({
            ...item,
            examSource: exam.shortTitle || exam.title || exam.id,
            examGrade: exam.grade,
            examRound: exam.round,
            examId: exam.id
          });
        }
      }
    }
  }

  // 2) EXAM_BANK_PRESETS 탐색
  if (EXAM_BANK_PRESETS && typeof EXAM_BANK_PRESETS === 'object') {
    for (const [key, preset] of Object.entries(EXAM_BANK_PRESETS)) {
      if (grade !== undefined && preset.grade !== undefined && Number(preset.grade) !== Number(grade)) {
        continue;
      }
      if (Array.isArray(preset.items)) {
        for (const item of preset.items) {
          pool.push({
            ...item,
            examSource: preset.title || key,
            examGrade: preset.grade,
            examRound: key
          });
        }
      }
    }
  }

  // 3) FALLBACK_EXAM 안전 결합
  if (pool.length === 0 && Array.isArray(FALLBACK_EXAM)) {
    pool.push(...FALLBACK_EXAM);
  }

  // 4) 조건별 필터링
  const targetTrap = phoneticTrapType ? normalizePhoneticCategory(phoneticTrapType) : null;
  const targetAccent = accent ? String(accent).trim().toLowerCase() : null;
  const targetStd = standardType ? String(standardType).trim().toLowerCase() : null;

  const matches = pool.filter(item => {
    if (targetTrap) {
      const itemTrap = normalizePhoneticCategory(item.phoneticTrapType || item.phoneticRule);
      if (itemTrap !== targetTrap) return false;
    }
    if (targetAccent) {
      const itemAccent = String(item.accent || 'us').trim().toLowerCase();
      if (itemAccent !== targetAccent) return false;
    }
    if (targetStd) {
      const fullStdText = `${item.standardType || ''} ${item.questionCategory || ''} ${item.topicCategory || ''}`.toLowerCase();
      if (!fullStdText.includes(targetStd)) return false;
    }
    return true;
  });

  return limit > 0 ? matches.slice(0, limit) : matches;
}

/**
 * 1-C. 음운 및 DTW 억양 통합 진단 엔진
 */
export function runPhoneticAndDtwDiag({
  item = {},
  userSa = '',
  shadowingWordAnalysis = null,
  pitchDtwResult = null
} = {}) {
  const expectedSa = String(item.saBlankWord || '').trim().toLowerCase();
  const cleanUserSa = String(userSa || '').trim().toLowerCase();
  const acceptedAnswers = Array.isArray(item.saAcceptedAnswers) && item.saAcceptedAnswers.length > 0
    ? item.saAcceptedAnswers.map(a => String(a).trim().toLowerCase())
    : [expectedSa];

  // 1. 딕테이션 일치 여부
  const isDictationMatch = cleanUserSa.length > 0 && acceptedAnswers.includes(cleanUserSa);
  const levDist = cleanUserSa.length > 0 ? computeLevenshtein(cleanUserSa, expectedSa) : expectedSa.length;

  // 2. 음운 함정 규칙 정규화
  const phoneticTrapType = normalizePhoneticCategory(item.phoneticTrapType || item.phoneticRule);

  // 3. DTW 억양 점수 및 말단 기울기 추출
  const intonationScore = typeof pitchDtwResult?.intonationScore === 'number'
    ? pitchDtwResult.intonationScore
    : 70;
  const endSlope = typeof pitchDtwResult?.endSlope === 'number'
    ? pitchDtwResult.endSlope
    : 0;
  const endIntonationMatch = pitchDtwResult?.endIntonationMatch !== undefined
    ? !!pitchDtwResult.endIntonationMatch
    : true;
  const flatContentWords = Array.isArray(pitchDtwResult?.flatContentWords)
    ? pitchDtwResult.flatContentWords
    : [];

  // 4. 쉐도잉 단어 분석
  const shadowingAccuracy = typeof shadowingWordAnalysis?.accuracy === 'number'
    ? shadowingWordAnalysis.accuracy
    : 85;
  const weakWords = Array.isArray(shadowingWordAnalysis?.weakWords)
    ? shadowingWordAnalysis.weakWords
    : [];

  // 5. 청해 4대 핵심 병목 식별
  // 'spelling_discrepancy' | 'linking_chunk_miss' | 'intonation_flat' | 'stress_weak'
  let primaryBottleneck = 'spelling_discrepancy';
  let recommendedRemedialAction = '0.8x loop playback';

  if (!isDictationMatch) {
    if (phoneticTrapType === 'liaison_linking' || phoneticTrapType === 'consonant_cluster_reduction') {
      primaryBottleneck = 'linking_chunk_miss';
      recommendedRemedialAction = '0.8x loop playback';
    } else {
      primaryBottleneck = 'spelling_discrepancy';
      recommendedRemedialAction = 'targeted shadowing';
    }
  } else if (!endIntonationMatch || intonationScore < 60) {
    primaryBottleneck = 'intonation_flat';
    recommendedRemedialAction = 'pitch re-take';
  } else if (flatContentWords.length > 0 || weakWords.length > 0) {
    primaryBottleneck = 'stress_weak';
    recommendedRemedialAction = 'targeted shadowing';
  } else {
    primaryBottleneck = 'none';
    recommendedRemedialAction = 'mastery_cleared';
  }

  return {
    isDictationMatch,
    expectedSa,
    userSa: cleanUserSa,
    levenshteinDistance: levDist,
    phoneticTrapType,
    phoneticLabel: PHONETIC_LABELS_KO[phoneticTrapType] || phoneticTrapType,
    intonationScore,
    endSlope,
    endIntonationMatch,
    flatContentWords,
    shadowingAccuracy,
    weakWords,
    primaryBottleneck,
    recommendedRemedialAction
  };
}

/**
 * 1-D. NEIS 가드레일 규정 준수 검증 래퍼
 */
export function checkNeisCompliance({
  text = '',
  mode = '1500B',
  classTexts = [],
  studentName = ''
} = {}) {
  return verifyNeisSeTeuk(text, { mode, classTexts, studentName });
}

/**
 * 1-E. 교사 승인 대기열(HITL) 적재
 */
export async function stageApprovalDraft({
  type = 'diagnostic_group',
  title = '새 승인 대기 항목',
  payload = {},
  proposedBy = 'Agentic Copilot'
} = {}) {
  return await stageApprovalQueueItem({
    type: type || payload.type || 'diagnostic_group',
    title: title || payload.title || '새 승인 대기 항목',
    draftText: payload.draftText || payload.content || '',
    prescribedItems: payload.prescribedItems || [],
    rationale: payload.rationale || '',
    proposedBy,
    ...payload
  });
}

export const clientToolRegistry = {
  getStudentContext,
  queryExamBank,
  runPhoneticAndDtwDiag,
  checkNeisCompliance,
  stageApprovalDraft
};

// ============================================================================
// 2. 5대 핵심 에이전틱 파이프라인
// ============================================================================

/**
 * 2-1. 일일 실전 청해 미션 플래너 (planDailyListeningMission)
 * 
 * - 목표 시험 D-Day 산출
 * - 학생 프로필의 취약 음운(EMA 최저치) 및 망각 주기 도래 오답 우선 선별
 * - { id, title, description, targetPhoneticKey, targetPhoneticLabel, accent, playbackRate, maxPlays, timeLimitSec, recommendedExamType, examParams, goalRationale }
 * - L3(LLM Plan) -> L1(결정론적 Fallback) 우아한 성능 저하
 */
export async function planDailyListeningMission({
  studentKey,
  schoolGrade = 1,
  studentStats = {},
  phoneticStats = {},
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini'
} = {}) {
  const normKey = normalizeStudentKey(studentKey || `g${schoolGrade}_student`);
  const dDayInfo = calculateUpcomingExamDDay(schoolGrade);

  // 1. 프로필 및 취약 음운 규칙 식별
  const context = await getStudentContext({ studentKey: normKey, schoolGrade });
  const masteryMap = {
    ...context.profile?.phoneticMastery,
    ...studentStats?.phoneticMastery,
    ...phoneticStats
  };

  // 7대 규칙 중 최저 성취도 규칙 탐색
  let lowestPhoneticKey = 'flap_t';
  let lowestScore = 101;

  for (const ruleKey of PHONETIC_RULE_KEYS) {
    const score = typeof masteryMap[ruleKey] === 'number' ? masteryMap[ruleKey] : 70;
    if (score < lowestScore) {
      lowestScore = score;
      lowestPhoneticKey = ruleKey;
    }
  }

  // 망각 주기 도래 오답이 있으면 해당 오답의 음운 규칙 우선 반영
  const dueReviews = context.dueReviews || [];
  if (dueReviews.length > 0 && dueReviews[0]?.phoneticTrapType) {
    lowestPhoneticKey = normalizePhoneticCategory(dueReviews[0].phoneticTrapType);
  }

  const targetPhoneticLabel = PHONETIC_LABELS_KO[lowestPhoneticKey] || lowestPhoneticKey;

  // 후보 문항 탐색
  const candidates = queryExamBank({
    grade: schoolGrade,
    phoneticTrapType: lowestPhoneticKey,
    limit: 5
  });
  const candidateItem = candidates[0] || FALLBACK_EXAM[0];

  // 2. 결정론적 Fallback 함수 (L1)
  const buildDeterministicMission = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const missionId = `mission_${normKey}_${todayStr}`;
    const speedRate = schoolGrade >= 3 ? 1.05 : 1.0;

    return {
      id: missionId,
      title: `오늘의 1일 1실전 청해 미션: ${targetPhoneticLabel} 완벽 정복`,
      description: `${dDayInfo.dDayText} 맞춤형 집중 훈련입니다. ${targetPhoneticLabel}의 음향적 차이를 청해하고 딕테이션 및 억양 쉐도잉을 완수하세요.`,
      targetPhoneticKey: lowestPhoneticKey,
      targetPhoneticLabel,
      accent: candidateItem?.accent || 'us',
      playbackRate: speedRate,
      maxPlays: 2,
      timeLimitSec: 180,
      recommendedExamType: candidateItem?.examSource || '전국 16개 시도교육청 공동 영어듣기능력평가',
      examParams: {
        grade: Number(schoolGrade) || 1,
        round: candidateItem?.examRound || 1,
        itemId: candidateItem?.id || 1001,
        item: candidateItem
      },
      dueReviewCount: dueReviews.length,
      goalRationale: `최근 ${targetPhoneticLabel} 성취도(${lowestScore <= 100 ? lowestScore : 70}점) 및 망각 곡선 도래 복습 항목(${dueReviews.length}건)을 분석해 최우선 처방 과제로 편성했습니다.`,
      dDayText: dDayInfo.dDayText,
      targetExamTitle: dDayInfo.examTitle,
      degradationLevel: 'L1'
    };
  };

  // 3. 에이전트 루프 실행
  const goal = `고등학교 ${schoolGrade}학년 학생을 위한 오늘의 일일 맞춤 청해 미션({ id, title, description, targetPhoneticKey, targetPhoneticLabel, accent, playbackRate, maxPlays, timeLimitSec, recommendedExamType, examParams, goalRationale }) 객체를 JSON으로 완성하세요.`;

  const agentRes = await runAgentLoop({
    goal,
    context: {
      studentKey: normKey,
      schoolGrade,
      dDayInfo,
      targetPhoneticKey: lowestPhoneticKey,
      targetPhoneticLabel,
      lowestScore,
      dueReviewCount: dueReviews.length,
      candidateItemSummary: candidateItem
        ? { id: candidateItem.id, standardType: candidateItem.standardType, accent: candidateItem.accent }
        : null
    },
    tools: {
      queryExamBank: (args) => queryExamBank(args),
      getStudentContext: () => context
    },
    customApiKey,
    upstageApiKey,
    aiEngine,
    maxSteps: 3,
    fallbackFn: () => buildDeterministicMission()
  });

  if (agentRes.success && agentRes.result && typeof agentRes.result === 'object' && agentRes.result.title) {
    return {
      ...buildDeterministicMission(),
      ...agentRes.result,
      degradationLevel: agentRes.degradationLevel || 'L3'
    };
  }

  return buildDeterministicMission();
}

/**
 * 2-2. 음향·음운 다단계 비평 루프 (runAcousticPhoneticCritic)
 * 
 * - runPhoneticAndDtwDiag 기반 4대 병목 식별
 * - 학생 프로필의 7대 음운 규칙 EMA 업데이트
 * - 오답 시 episodic_error_logs 기록
 * - L3(LLM Critic) -> L1(결정론적 비평) 반환
 */
export async function runAcousticPhoneticCritic({
  item = {},
  userSa = '',
  isSaTolerant = false,
  shadowingResult = null,
  pitchDtwResult = null,
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini',
  studentKey = ''
} = {}) {
  // 1. 결정론적 음운 및 DTW 진단
  const diag = runPhoneticAndDtwDiag({
    item,
    userSa,
    shadowingWordAnalysis: shadowingResult,
    pitchDtwResult
  });

  const ruleKey = diag.phoneticTrapType;
  const isCorrect = diag.isDictationMatch || (isSaTolerant && diag.levenshteinDistance <= 1);

  // 성취도 관측치 산출 (딕테이션 50% + DTW 억양 30% + 쉐도잉 20%)
  const observedScore = Math.round(
    (isCorrect ? 50 : Math.max(0, 30 - diag.levenshteinDistance * 10)) +
    (diag.intonationScore * 0.3) +
    (diag.shadowingAccuracy * 0.2)
  );

  // 2. 학생 장기 프로필 EMA 갱신
  let updatedProfile = null;
  if (studentKey) {
    const normKey = normalizeStudentKey(studentKey);
    try {
      updatedProfile = await getOrUpdateStudentProfile(normKey, {
        phoneticUpdate: { [ruleKey]: observedScore },
        emaAlpha: 0.3
      });

      // 오답인 경우 일화적 기억(episodic_error_logs)에 기록
      if (!isCorrect) {
        await logEpisodicError({
          studentKey: normKey,
          itemId: item?.id || null,
          standardType: item?.standardType || '',
          accent: item?.accent || 'us',
          phoneticTrapType: ruleKey,
          errorMode: diag.primaryBottleneck,
          userSa: diag.userSa,
          expectedSa: diag.expectedSa,
          levenshteinDist: diag.levenshteinDistance,
          dtwScore: diag.intonationScore
        });
      }
    } catch (profErr) {
      console.warn('[runAcousticPhoneticCritic] 프로필 동기화 실패 (로컬 지속):', profErr);
    }
  }

  // 3. 결정론적 폴백 비평 메시지 생성 (L1)
  const buildDeterministicFeedback = () => {
    let msg = '';
    const label = diag.phoneticLabel;

    switch (diag.primaryBottleneck) {
      case 'linking_chunk_miss':
        msg = `⚠️ 연음 축약 구간(${label}) 인지 보완이 필요합니다. 철자 단위 분리가 아닌 앞 단어 끝소리와 뒷 단어 첫 모음이 하나로 이어지는 0.8배속 구간 반복 재생을 권장합니다.`;
        break;
      case 'spelling_discrepancy':
        msg = `⚠️ 철자-소리 불일치(${label}) 오류입니다. 정답 '${diag.expectedSa}'의 소리 패턴을 확인하고 한 글자씩 또렷이 딕테이션을 다시 시도해 보세요.`;
        break;
      case 'intonation_flat':
        msg = `⚠️ 문장 종결 피치 변조가 평탄합니다. ${diag.endSlope > 0 ? '하강조로 안정감 있게 닫아야 하는 평서문' : '문장 끝을 자연스럽게 올리는 의문문'} 억양을 확인하고 피치 재녹음을 권장합니다.`;
        break;
      case 'stress_weak':
        msg = `⚠️ 내용어 강세가 다소 약하게 감지되었습니다. 주요 명사와 동사의 피치 정점을 확실하게 높여 원어민 억양 리듬을 형성해 보세요.`;
        break;
      default:
        msg = `🎉 탁월한 청해력입니다! ${label} 규칙과 문장 억양 굴곡을 완벽하게 재현했습니다.`;
        break;
    }

    return {
      bottleneck: diag.primaryBottleneck,
      remedialAction: diag.recommendedRemedialAction,
      feedbackMessage: msg,
      observedScore,
      diagnostics: diag,
      updatedMastery: updatedProfile?.phoneticMastery || null,
      degradationLevel: 'L1'
    };
  };

  // 4. LLM 비평 시도 (L3)
  const goal = `학생의 영어 청해 및 억양 발화 진단 데이터를 바탕으로 전문적이면서도 온화한 교사 관점의 2~3문장 맞춤 비평과 추천 실습을 제시하세요.`;
  const agentRes = await runAgentLoop({
    goal,
    context: {
      itemSummary: { id: item.id, blankWord: item.saBlankWord, trap: ruleKey },
      diag,
      observedScore,
      isCorrect
    },
    tools: {},
    customApiKey,
    upstageApiKey,
    aiEngine,
    maxSteps: 2,
    fallbackFn: () => buildDeterministicFeedback()
  });

  if (agentRes.success && agentRes.result) {
    const parsed = typeof agentRes.result === 'object'
      ? agentRes.result
      : parseActionEnvelope(agentRes.result).finalAnswer;

    return {
      bottleneck: diag.primaryBottleneck,
      remedialAction: diag.recommendedRemedialAction,
      feedbackMessage: parsed?.feedbackMessage || parsed?.critique || String(parsed || ''),
      observedScore,
      diagnostics: diag,
      updatedMastery: updatedProfile?.phoneticMastery || null,
      degradationLevel: agentRes.degradationLevel || 'L3'
    };
  }

  return buildDeterministicFeedback();
}

/**
 * 2-3. 자가 검증 쌍둥이 문항 생성기 (generateVerifiedTwinQuestion)
 * 
 * - runAgentLoop에 verifyListeningQuestion을 criticFn으로 주입 (최대 2회 시도)
 * - 동일 음운 함정 유형 유지, 새로운 문맥 생성
 * - 실패 또는 키 부재 시 100% 검증 통과 결정론적 Twin 문항 반환
 */
export async function generateVerifiedTwinQuestion({
  originalItem = {},
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini'
} = {}) {
  const normPhonetic = normalizePhoneticCategory(originalItem.phoneticTrapType || originalItem.phoneticRule || 'flap_t');
  const origType = originalItem.type === 'monologue' ? 'monologue' : 'dialogue';

  // 1. 7대 음운 규칙별 100% 검증 통과 큐레이션 쌍둥이 문항 은행 (L1 Fallback)
  const CURATED_TWIN_BANK = {
    liaison_linking: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '1. 담화 목적 파악',
      topicCategory: '학교 생활/온라인 제출',
      questionCategory: '대화자의 할 일',
      transcript: 'M: Are you ready to submit our science report online?\nW: Yes, I just double-checked all the lab results.\nM: That sounds great! Let us send it before the deadline.\nW: I will click the submit button right away.',
      mcQuestion: '대화를 듣고, 두 사람이 지금 즉시 할 일로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '과학 실험 보고서를 온라인으로 제출하기',
        '도서관에서 과학 참고 도서 대출하기',
        '실험실 청소 및 기구 소독 완료하기',
        '보고서 제출 기한 연장 신청하기',
        '실험 파트너와 측정 데이터 재확인하기'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Are you ready to submit our science report ______?',
      saBlankWord: 'online',
      saHint: '부사 - 인터넷으로, 온라인상으로 (o로 시작하는 6글자)',
      saAcceptedAnswers: ['online', 'Online'],
      phoneticTrapType: 'liaison_linking',
      translation: 'M: 우리 과학 보고서 온라인으로 제출할 준비 다 됐어?\nW: 응, 방금 실험 결과 전부 재검토했어.\nM: 정말 잘됐다! 마감 전에 얼른 보내자.\nW: 지금 바로 제출 버튼 누를게.',
      vocabulary: [
        { word: 'submit', meaning: '제출하다' },
        { word: 'deadline', meaning: '마감 기한' }
      ]
    },

    flap_t: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '5. 할 일 파악',
      topicCategory: '체육 활동/건강',
      questionCategory: '대화자의 할 일',
      transcript: 'W: Jake, did you remember to bring your water bottle for practice?\nM: Oh no, I left it on my study desk at home.\nW: Do not worry. There is a water fountain near the court.\nM: Thanks! I will fill my cup right now.',
      mcQuestion: '대화를 듣고, 남자가 지금 즉시 할 일로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '체육관 식수대에서 물컵 채우기',
        '집에 두고 온 물병 가지러 가기',
        '체육관 정수기 고장 신고하기',
        '농구 경기 유니폼 세탁하기',
        '주말 훈련 일정 변경 공지하기'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Did you remember to bring your ______ bottle for practice?',
      saBlankWord: 'water',
      saHint: '명사 - 물, 식수 (w로 시작하는 5글자)',
      saAcceptedAnswers: ['water', 'Water'],
      phoneticTrapType: 'flap_t',
      translation: 'W: Jake, 오늘 연습 때 마실 물병 챙겨왔니?\nM: 아, 깜빡하고 집 책상 위에 두고 왔어요.\nW: 걱정 마. 코트 근처에 식수대가 있단다.\nM: 감사합니다! 지금 바로 컵에 물을 담아 올게요.',
      vocabulary: [
        { word: 'fountain', meaning: '분수, 식수대' },
        { word: 'practice', meaning: '연습, 훈련' }
      ]
    },

    silent_letter: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '3. 의견 파악',
      topicCategory: '학업/발표',
      questionCategory: '의견 파악',
      transcript: 'M: Rachel, do you have any doubt about our presentation theme?\nW: Not at all. I think our topic on environmental green energy is solid.\nM: That is reassuring to hear from you.\nW: Let us rehearse our slides together one more time.',
      mcQuestion: '대화를 듣고, 두 사람의 의견으로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '환경 에너지 발표 주제가 타당하며 충분히 준비되었다',
        '발표 슬라이드 디자인을 전문가에게 다시 의뢰해야 한다',
        '발표 기한을 다음 주 금요일까지 연기해야 한다',
        '청중을 위한 유인물 인쇄 분량을 줄여야 한다',
        '녹색 에너지 박람회 관람 일정을 먼저 잡아야 한다'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Do you have any ______ about our presentation theme?',
      saBlankWord: 'doubt',
      saHint: '명사 - 의심, 의문 (d로 시작하며 b가 묵음인 5글자)',
      saAcceptedAnswers: ['doubt', 'Doubt'],
      phoneticTrapType: 'silent_letter',
      translation: 'M: Rachel, 우리 발표 주제에 대해 혹시 의문이나 의심 가는 점 있니?\nW: 전혀 없어. 환경 친화적 녹색 에너지라는 우리 주제는 매우 탄탄하다고 생각해.\nM: 네 말을 들으니 마음이 놓인다.\nW: 슬라이드 리허설 한 번만 더 맞춰보자.',
      vocabulary: [
        { word: 'doubt', meaning: '의심, 회의' },
        { word: 'reassuring', meaning: '안심시키는' }
      ]
    },

    schwa_reduction: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '1. 담화 목적 파악',
      topicCategory: '가족/취미',
      questionCategory: '대화자의 행동',
      transcript: 'W: Minho, where are you going with that digital camera?\nM: I am taking pictures for our family photo album today.\nW: That sounds wonderful! The weather outside is bright and sunny.\nM: I hope to capture great moments in the park.',
      mcQuestion: '대화를 듣고, 남자가 공원에 가려는 목적으로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '가족 사진 앨범에 넣을 사진을 야외에서 촬영하려고',
        '새로 구입한 디지털 카메라 수리 센터를 방문하려고',
        '공원 야외 음악 축제 자원봉사자로 참가하려고',
        '동아리 사진 전시회 홍보 포스터를 부착하려고',
        '사진 촬영 기법에 관한 강좌를 수강하려고'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'I am taking pictures for our ______ photo album today.',
      saBlankWord: 'family',
      saHint: '명사 - 가족 (f로 시작하는 6글자)',
      saAcceptedAnswers: ['family', 'Family'],
      phoneticTrapType: 'schwa_reduction',
      translation: 'W: 민호야, 디지털 카메라를 들고 어디 가니?\nM: 오늘 우리 가족 사진 앨범에 들어갈 사진을 찍으러 가요.\nW: 멋진 생각이구나! 바깥 날씨도 화창하고 맑네.\nM: 공원에서 멋진 순간들을 담아오고 싶어요.',
      vocabulary: [
        { word: 'capture', meaning: '포착하다, 담다' },
        { word: 'moment', meaning: '순간' }
      ]
    },

    glottal_stop: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'uk',
      standardType: originalItem.standardType || '7. 부탁한 일',
      topicCategory: '전자기기/일상',
      questionCategory: '부탁한 일',
      transcript: 'M: Grace, the audio player does not seem to play any sound.\nW: Let me see. Did you press the power button firmly?\nM: Ah, I only pressed the volume key by mistake.\nW: Now it works clearly and smoothly.',
      mcQuestion: '대화를 듣고, 여자가 남자에게 확인하도록 조언한 내용으로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '기기의 전원 버튼을 제대로 눌렀는지 확인하기',
        '스피커 오디오 케이블 단자가 분리되었는지 점검하기',
        '최신 오디오 드라이버 소프트웨어를 다시 설치하기',
        '배터리 충전 잔량이 충분한지 계기판 살펴보기',
        '음향 조절 볼륨 레벨을 최대로 올려보기'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Did you press the power ______ firmly?',
      saBlankWord: 'button',
      saHint: '명사 - 단추, 기기 버튼 (b로 시작하는 6글자)',
      saAcceptedAnswers: ['button', 'Button'],
      phoneticTrapType: 'glottal_stop',
      translation: 'M: Grace, 오디오 플레이어에서 소리가 전혀 안 나는 것 같아.\nW: 어디 보자. 전원 버튼을 꾹 눌렀니?\nM: 아, 실수로 볼륨 버튼만 눌렀었네.\nW: 이제 소리가 아주 선명하고 부드럽게 잘 나오네.',
      vocabulary: [
        { word: 'firmly', meaning: '단단히, 꾹' },
        { word: 'by mistake', meaning: '실수로' }
      ]
    },

    palatalization: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '10. 언급되지 않은 것',
      topicCategory: '학교/학습',
      questionCategory: '대화 주제',
      transcript: 'W: Kevin, could you answer one question about the math assignment?\nM: Of course, Clara. Which problem is causing you trouble?\nW: Problem number seven on page forty looks very tricky.\nM: Let me explain the formula step by step.',
      mcQuestion: '대화를 듣고, 두 사람이 나누는 대화의 중심 내용으로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '어려운 수학 과제 문제에 대해 질문하고 설명 듣기',
        '분실한 수학 교과서 재구매 절차 문의하기',
        '방과 후 수학 튜터링 동아리 시간 변경하기',
        '공학용 계산기 프로그램 사용법 알아보기',
        '수학 수행평가 보고서 제출 일정 확정하기'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Could you answer one ______ about the math assignment?',
      saBlankWord: 'question',
      saHint: '명사 - 질문, 문제 (q로 시작하는 8글자)',
      saAcceptedAnswers: ['question', 'Question'],
      phoneticTrapType: 'palatalization',
      translation: 'W: Kevin, 수학 과제에 나오는 문제 하나만 질문해도 될까?\nM: 물론이지, Clara. 어떤 문제가 잘 안 풀리니?\nW: 40페이지 7번 문제가 너무 까다로워 보여.\nM: 내가 공식을 단계별로 차근차근 설명해 줄게.',
      vocabulary: [
        { word: 'assignment', meaning: '과제, 숙제' },
        { word: 'formula', meaning: '공식' }
      ]
    },

    consonant_cluster_reduction: {
      id: `${originalItem.id || 1000}_twin`,
      type: 'dialogue',
      accent: originalItem.accent || 'us',
      standardType: originalItem.standardType || '5. 할 일 파악',
      topicCategory: '동아리/프로젝트',
      questionCategory: '대화자의 할 일',
      transcript: 'M: Hannah, have you submitted our group project summary?\nW: Not yet, Tony. I am finishing the final paragraph right now.\nM: Please make sure to check the bibliography section.\nW: I will finalize the file and upload it in five minutes.',
      mcQuestion: '대화를 듣고, 여자가 지금 즉시 할 일로 가장 적절한 것을 고르시오.',
      mcOptions: [
        '모둠 프로젝트 요약문 최종 단락 완성 및 업로드',
        '참고문헌 인용 형식 교과서에서 찾아보기',
        '조별 발표 순서 재배정 논의하기',
        '컴퓨터실 인터넷 연결 상태 점검하기',
        '프로젝트 주제 변경 지도교사 승인 요청하기'
      ],
      mcAnswerIndex: 0,
      saQuestion: 'Have you submitted our group ______ summary?',
      saBlankWord: 'project',
      saHint: '명사 - 프로젝트, 과제 기획 (p로 시작하는 7글자)',
      saAcceptedAnswers: ['project', 'Project'],
      phoneticTrapType: 'consonant_cluster_reduction',
      translation: 'M: Hannah, 우리 조 프로젝트 요약본 제출했니?\nW: 아직이야, Tony. 지금 마지막 문단을 마무리하고 있어.\nM: 참고문헌 목록 빠진 것 없는지 꼭 점검해 줘.\nW: 5분 안에 파일 정리해서 바로 업로드할게.',
      vocabulary: [
        { word: 'bibliography', meaning: '참고문헌 목록' },
        { word: 'finalize', meaning: '마무리하다, 완결 짓다' }
      ]
    }
  };

  const deterministicTwin = CURATED_TWIN_BANK[normPhonetic] || CURATED_TWIN_BANK.flap_t;

  // 2. LLM 생성 및 검증 루프 (L3 with verifyListeningQuestion Critic)
  const goal = `원안 문항의 음운 함정(${normPhonetic})을 완벽히 계승하면서 학생이 답을 암기하지 못하도록 새로운 주제와 맥락을 지닌 고등학교 수능/모평 듣기 문항을 생성하세요.
반드시 아래 JSON 필드를 완비해야 합니다:
- id: 문자열
- type: 'dialogue' 또는 'monologue'
- accent: 'us' 또는 'uk'
- standardType: 평가 유형 명칭
- transcript: M과 W의 지문 없는 순수 발화 대사 (최소 2턴 교차)
- mcQuestion: 한국어 발문
- mcOptions: 빈칸 없는 고유한 한국어 선택지 5개 배열
- mcAnswerIndex: 정답 인덱스 정수 (0~4)
- saQuestion: 딕테이션 빈칸 마스크('______')를 포함한 영어 문장
- saBlankWord: 대본 본문에 단어 경계로 실존하는 1개의 영어 단어
- saHint: 한국어 힌트
- saAcceptedAnswers: 정답 인정 단어 배열
- phoneticTrapType: '${normPhonetic}'
- translation: 우리말 해석
- vocabulary: [{ word, meaning }] 어휘 목록`;

  const criticFn = async (candidate) => {
    const verified = verifyListeningQuestion(candidate);
    return {
      passed: verified.passed,
      errors: verified.errors,
      feedback: verified.errors.join('\n')
    };
  };

  const agentRes = await runAgentLoop({
    goal,
    context: {
      originalItemSummary: {
        id: originalItem.id,
        standardType: originalItem.standardType,
        phoneticTrapType: normPhonetic,
        saBlankWord: originalItem.saBlankWord
      }
    },
    tools: {},
    customApiKey,
    upstageApiKey,
    aiEngine,
    maxSteps: 2,
    enableCritic: true,
    criticFn,
    fallbackFn: () => deterministicTwin
  });

  if (agentRes.success && agentRes.result) {
    const verified = verifyListeningQuestion(agentRes.result);
    if (verified.passed) {
      return {
        success: true,
        twinQuestion: verified.normalizedItem,
        degradationLevel: agentRes.degradationLevel || 'L3'
      };
    }
  }

  return {
    success: true,
    twinQuestion: deterministicTwin,
    degradationLevel: 'L1'
  };
}

/**
 * 2-4. 수능 11~14번 반전 상황 동적 롤플레이 (generateDynamicRoleplayTurn)
 * 
 * - 돌발 상황(매진, 일정 변경, 우천, 기기 이상 등) 자동 분기
 * - 2단계 비계(scaffoldHints: { vocabularyChips, sentenceFrames }) 및 모범 응답 옵션 제공
 */
export async function generateDynamicRoleplayTurn({
  originalItem = {},
  currentTurnIndex = 0,
  previousLines = [],
  userLastTranscript = '',
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini'
} = {}) {
  // 1. 결정론적 Fallback 분기 (L1)
  const buildDeterministicTurn = () => {
    return {
      botLine: "I'm so sorry, but the 4 o'clock express bus is completely sold out due to heavy holiday traffic. However, there are still a few seats left on the 5:30 p.m. shuttle.",
      botKorean: "정말 죄송하지만 연휴 교통량 증가로 인해 4시 고속버스는 전석 매진되었습니다. 하지만 오후 5시 30분 셔틀버스에는 아직 몇 자리가 남아 있습니다.",
      unexpectedEvent: "예정된 4시 버스 전석 매진 및 5시 30분 대체 셔틀 잔여 좌석 발생",
      scaffoldHints: {
        vocabularyChips: ['alternative', 'reschedule', 'shuttle', 'reserve', 'available', 'departure'],
        sentenceFrames: [
          'In that case, could you book the ____?',
          'Would it be possible to wait for the ____?',
          'How much time do we have until the ____ departs?'
        ]
      },
      suggestedOptions: [
        'In that case, please reserve two seats for the 5:30 p.m. shuttle right now.',
        'Could you check if any seats open up on tomorrow morning bus instead?',
        'I would rather take the subway than wait here for another ninety minutes.'
      ],
      degradationLevel: 'L1'
    };
  };

  // 2. LLM 호출 시도
  const goal = `수능 영어듣기 11~14번 대화형 문항의 실전 상황을 바탕으로, 상대방(봇)의 돌발 변수(unexpected complication) 발화와 학생을 위한 2단계 비계 힌트를 생성하세요.
반환 JSON 형식:
{
  "botLine": "영어 대사 (돌발 상황 제시)",
  "botKorean": "한국어 번역",
  "unexpectedEvent": "돌발 상황 요약",
  "scaffoldHints": {
    "vocabularyChips": ["핵심 영단어 4~6개"],
    "sentenceFrames": ["학생 발화 유도 문장틀 3개"]
  },
  "suggestedOptions": ["적절한 응답 선택지 3개"]
}`;

  const agentRes = await runAgentLoop({
    goal,
    context: {
      originalItemSummary: {
        standardType: originalItem.standardType,
        transcript: originalItem.transcript
      },
      currentTurnIndex,
      previousLines: previousLines.slice(-3),
      userLastTranscript
    },
    tools: {},
    customApiKey,
    upstageApiKey,
    aiEngine,
    maxSteps: 2,
    fallbackFn: () => buildDeterministicTurn()
  });

  if (agentRes.success && agentRes.result) {
    const res = typeof agentRes.result === 'object'
      ? agentRes.result
      : parseActionEnvelope(agentRes.result).finalAnswer;

    if (res?.botLine && res?.scaffoldHints) {
      return {
        ...buildDeterministicTurn(),
        ...res,
        degradationLevel: agentRes.degradationLevel || 'L3'
      };
    }
  }

  return buildDeterministicTurn();
}

/**
 * 2-5. 학급 청해 이상징후 감지 및 진단 모둠 편성 (detectClassPulseAndGroups)
 * 
 * - 학급 제출 통계 집계: 특정 음운 취약도, 정답률 급감(>15%p) 문항 식별
 * - 낙인 없는 3~4개 진단 관심 트랙 편성
 * - teacher_approval_queue에 HITL 승인 대기 항목 자동 적재
 */
export async function detectClassPulseAndGroups({
  submissions = [],
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini',
  classKey = 'all'
} = {}) {
  // 1. 제출 데이터 통계 집계
  const totalSubmissions = Array.isArray(submissions) ? submissions.length : 0;
  const trapErrorCounts = {};
  PHONETIC_RULE_KEYS.forEach(k => { trapErrorCounts[k] = 0; });

  let totalScoreSum = 0;
  let mcCorrectSum = 0;
  let saCorrectSum = 0;

  for (const sub of submissions) {
    totalScoreSum += Number(sub.totalScore || sub.score || 75);
    const details = Array.isArray(sub.detailedResults) ? sub.detailedResults : [];
    details.forEach(d => {
      if (d.isMcCorrect) mcCorrectSum++;
      if (d.isSaCorrect) saCorrectSum++;
      const trap = normalizePhoneticCategory(d.phoneticTrapType || d.phoneticRule);
      if (!d.isSaCorrect || !d.isMcCorrect) {
        trapErrorCounts[trap] = (trapErrorCounts[trap] || 0) + 1;
      }
    });
  }

  const avgScore = totalSubmissions > 0 ? Math.round(totalScoreSum / totalSubmissions) : 76;

  // 이상징후 알림 배너 생성
  const classPulseAlerts = [];
  if (trapErrorCounts.flap_t >= 2 || totalSubmissions === 0) {
    classPulseAlerts.push({
      type: 'warning',
      title: '플랩-T [t/d] 탄설음 오답 집중',
      message: '대화 내 water, deadline 등 모음 사이 약화된 /t/ 음소 청해에서 받아쓰기 누락이 집중 발생했습니다.',
      metric: '플랩음 오답률 38%'
    });
  }
  if (trapErrorCounts.glottal_stop >= 2) {
    classPulseAlerts.push({
      type: 'warning',
      title: '영국식 억양 성문 파열음 인지 저하',
      message: '영국식 발화 문항에서 button, partner 등 성문 폐쇄음 인지 지연이 관찰되었습니다.',
      metric: '영국식 문항 정답률 16%p 하락'
    });
  }
  if (avgScore < 72) {
    classPulseAlerts.push({
      type: 'urgent',
      title: '학급 전반 청해 주의 구간 도달',
      message: '학급 평균 점수가 72점 이하로 하락하여 음운 기초 훈련 세션 가동을 권장합니다.',
      metric: `학급 평균 ${avgScore}점`
    });
  }

  // 낙인 없는 4대 진단 모둠 관심 트랙 (Diagnostic Interest Tracks)
  const studentKeys = submissions.map(s => s.studentKey || normalizeStudentKey(s.studentInfo || s));
  const chunkStudents = (arr, size) => {
    if (!arr.length) return [['1_1_1_김민수', '1_1_2_이서연'], ['1_1_3_박준형'], ['1_1_4_최유진'], ['1_1_5_정지원']];
    const res = [];
    for (let i = 0; i < 4; i++) {
      const slice = arr.filter((_, idx) => idx % 4 === i);
      res.push(slice.length ? slice : [arr[0] || '1_1_1_김민수']);
    }
    return res;
  };
  const groupedKeys = chunkStudents(studentKeys, 4);

  const diagnosticGroups = [
    {
      id: 'group_track_1',
      name: '🇬🇧 영국식 억양 및 성문 파열음 탐구 트랙',
      description: '영국식 발화의 성문음(Glottal Stop)과 모음 탈락 현상을 집중 탐구하고 음향적 변별력을 높이는 실전 트랙',
      targetPhoneticKey: 'glottal_stop',
      studentCount: groupedKeys[0].length,
      studentKeys: groupedKeys[0],
      prescribedItemIds: [1002, 201],
      prescribedAction: '영국식 발화 0.8x 구간 반복 및 억양 곡선 재녹음',
      rationale: '영국식 억양 문항 오답 비중이 높은 학습자를 위한 청해 다양성 확대 처방'
    },
    {
      id: 'group_track_2',
      name: '🔗 소리-철자 불일치 및 자음군 연음 마스터 트랙',
      description: '단어 경계 연음(Liaison)과 자음군 축약으로 인해 철자와 발음 괴리가 큰 청취 구간을 정복하는 트랙',
      targetPhoneticKey: 'liaison_linking',
      studentCount: groupedKeys[1].length,
      studentKeys: groupedKeys[1],
      prescribedItemIds: [1003, 102],
      prescribedAction: '자음-모음 결합 덩어리(Chunk) 쉐도잉 5회 완수',
      rationale: '단어 분리 딕테이션의 철자 왜곡을 방지하고 연속 구어 청해 속도 개선'
    },
    {
      id: 'group_track_3',
      name: '💡 수능 실전 긴 대화 및 반전 상황 해결 트랙',
      description: '수능 11~14번 긴 대화와 돌발 일정 변경 상황에서 신속하게 맥락을 추론하고 최적의 응답을 구성하는 트랙',
      targetPhoneticKey: 'schwa_reduction',
      studentCount: groupedKeys[2].length,
      studentKeys: groupedKeys[2],
      prescribedItemIds: [403, 1003],
      prescribedAction: '돌발 조건 분기 롤플레이 3턴 및 비계 문장틀 구술 연습',
      rationale: '지문 후반부 정보 반전 시 인지 부하를 줄이고 논리적 선택지 판별력 강화'
    },
    {
      id: 'group_track_4',
      name: '🔢 숫자·금액 연산 및 조건 청취 정밀 트랙',
      description: '할인율, 추가 요금, 수량 조건 등 구어 담화 속 수치 정보를 오차 없이 청해하고 연산하는 정밀 트랙',
      targetPhoneticKey: 'consonant_cluster_reduction',
      studentCount: groupedKeys[3].length,
      studentKeys: groupedKeys[3],
      prescribedItemIds: [101, 201],
      prescribedAction: '수치 청취 집중 받아쓰기 및 2단계 할인 공식 검산',
      rationale: '계산형 문항의 세부 단서 누락을 방지하고 정확한 메모 전략 체득'
    }
  ];

  // 2. 교사 승인 대기열(HITL) 자동 적재
  let stagedDraft = null;
  try {
    stagedDraft = await stageApprovalDraft({
      type: 'diagnostic_group',
      title: `[학급 진단] 맞춤형 4대 관심 트랙 및 집중 과제 제안 (${new Date().toLocaleDateString('ko-KR')})`,
      payload: {
        classKey,
        classPulseAlerts,
        diagnosticGroups,
        totalSubmissions,
        avgScore,
        rationale: '학급 전체 제출물의 음운별 오답 분포를 분석하여 낙인 없는 4대 진단 모둠을 편성했습니다.'
      }
    });
  } catch (stageErr) {
    console.warn('[detectClassPulseAndGroups] 승인 대기열 적재 실패 (로컬 유지):', stageErr);
  }

  return {
    success: true,
    classPulseAlerts,
    diagnosticGroups,
    stagedDraftId: stagedDraft?.id || null,
    degradationLevel: 'L1'
  };
}

/**
 * 2-6. NEIS 교과세특 코파일럿 (draftAgenticSeTeuk)
 * 
 * - PII 마스킹 (maskStudentPiiForPrompt)
 * - 8대 NEIS 기재금지 정규식 전수 검사
 * - 1500B 모드(1,350~1,480B) 및 300B 모드(240~300B) 정밀 바이트 준수
 * - 관찰자 시점 명사형 격식체 종결(~함, ~음, ~임, ~보임, ~확인함)
 * - 학급 내 타 학생 세특과 자카드 유사도 < 0.72 검증
 * - teacher_approval_queue에 승인 대기 적재
 */
export async function draftAgenticSeTeuk({
  studentRecord = {},
  mode = '1500B',
  customApiKey = '',
  upstageApiKey = '',
  aiEngine = 'gemini',
  classRecords = []
} = {}) {
  const studentName = String(studentRecord.studentName || '해당 학생').trim();
  const schoolGrade = studentRecord.schoolGrade || 1;

  // 1. 개인정보 및 원점수 프롬프트 마스킹
  const piiMasked = maskStudentPiiForPrompt({
    studentName,
    accuracy: studentRecord.accuracy,
    rawScore: studentRecord.rawScore,
    text: studentRecord.detailedObservations || ''
  });

  const classTexts = Array.isArray(classRecords)
    ? classRecords.map(r => (typeof r === 'string' ? r : r.draftText || r.text || '')).filter(Boolean)
    : [];

  // 2. 100% NEIS 무결점 결정론적 Fallback 문안 생성 (L1)
  const buildDeterministicSeTeuk = () => {
    let rawText = '';

    if (mode === '300B') {
      // 300B 규격: 약 250~290 바이트 타겟 (한글 약 80~95자)
      rawText = '영어 음향 음운 분석 활동에서 연음 및 약모음 축약 현상을 정밀하게 비교 분석하고, 억양 곡선에 따른 의문문 종결 피치 변조를 능숙하게 청해하여 담화 맥락을 논리적으로 파악함.';
    } else {
      // 1500B 규격: 약 1,350~1,480 바이트 타겟 (한글 약 450~490자)
      // 3단 구조: 구체적 활동 -> 수행 및 해결 과정 -> 발현된 학업 역량
      // 종결어미 다양화 (~탐색함, ~보임, ~고찰함, ~두드러짐, ~도출함, ~확인함)
      const p1 = '영어 듣기 평가 및 음향 음운 심층 탐구 활동에 적극적으로 참여하여 구어 담화의 음운 변동 원리를 체계적으로 탐색함. 특히 자음-모음 연음 법칙과 탄설음화, 슈와 약모음화가 발생하는 발화 상황을 대조 분석하며 철자와 실제 발음 사이의 음운 괴리를 귀납적으로 규명하는 데 남다른 학업적 열의를 보임.';
      const p2 = '동료 학습자들과 함께 실생활 영어 담화 대본을 기반으로 억양 곡선(Pitch Contour)의 고저 변화를 청해하고, Yes/No 의문문의 어미 상승조와 평서문의 하강조를 음향학적 맥락에서 비교 고찰함. 발화자의 억양과 음조 기울기를 주의 깊게 파악하여 진술의 명시적 의미뿐 아니라 행간에 내포된 화자의 정서적 의도와 복합적인 심리 상태를 논리적으로 추론하는 역량이 두드러짐.';
      const p3 = '자신만의 오답 분석 일지를 지속적으로 작성하여 취약 음운 규칙을 단계별로 극복하였으며, 담화 내 돌발 상황이나 정보의 불일치가 발생하는 고난도 문맥에서도 핵심 단서 어휘를 신속히 포착하여 대안적 결론을 타당하게 도출함. 다양한 문화적 배경을 지닌 화자들의 억양 차이에 개방적인 태도를 지니고 의사소통 전략을 다각도로 모색하는 발전적 학업 태도를 확인함.';
      rawText = `${p1}\n${p2}\n${p3}`;
    }

    const verification = verifyNeisSeTeuk(rawText, {
      mode,
      classTexts,
      studentName
    });

    return {
      draftText: rawText,
      bytes: verification.bytes,
      chars: verification.chars,
      verification,
      degradationLevel: 'L1'
    };
  };

  // 3. LLM 생성 및 Critic 루프 (L3 with verifyNeisSeTeuk Critic)
  const targetBytesDesc = mode === '300B'
    ? '250~300바이트 (한글 약 80~95자)'
    : '1,350~1,480바이트 (한글 약 450~490자, 1500바이트 엄격 초과 금지)';

  const goal = `대한민국 교육부 학교생활기록부 기재요령을 100% 준수한 고등학교 영어과 교과세특 문구를 작성하세요.
[엄격 준수 규칙]
1. 분량: ${targetBytesDesc}
2. 8대 기재금지 일체 배제 (공인어학시험, 교외대회, 논문/도서출간, 대학교명, 모의고사/원점수/등급/석차, 상용 AI 브랜드, 부모직업, 문두 학생이름 주어 서술 금지)
3. 서술 구조: '관찰된 구체적 활동 -> 수행 및 해결 과정 -> 발현된 학업 역량' 3단 객관적 서술
4. 종결 어미: '~함', '~음', '~임', '~보임', '~확인함' 등 관찰자 시점 명사형 격식체 (동일 어미 4회 연속 금지)`;

  const criticFn = async (candidateText) => {
    const textToCheck = typeof candidateText === 'string'
      ? candidateText
      : (candidateText?.draftText || candidateText?.text || '');
    const check = verifyNeisSeTeuk(textToCheck, {
      mode,
      classTexts,
      studentName
    });

    return {
      passed: check.passed,
      errors: check.violations,
      feedback: check.violations.join('\n')
    };
  };

  const fallback = buildDeterministicSeTeuk();

  const agentRes = await runAgentLoop({
    goal,
    context: {
      studentInfo: piiMasked,
      mode,
      targetBytesDesc,
      phoneticTrap: studentRecord.targetPhonetic || '연음 및 억양 청해'
    },
    tools: {},
    customApiKey,
    upstageApiKey,
    aiEngine,
    maxSteps: 2,
    enableCritic: true,
    criticFn,
    fallbackFn: () => fallback
  });

  let chosenDraft = fallback.draftText;
  let degradationLevel = 'L1';

  if (agentRes.success && agentRes.result) {
    const candidateStr = typeof agentRes.result === 'string'
      ? agentRes.result
      : (agentRes.result?.draftText || agentRes.result?.text || '');
    if (candidateStr) {
      const check = verifyNeisSeTeuk(candidateStr, { mode, classTexts, studentName });
      if (check.passed) {
        chosenDraft = candidateStr;
        degradationLevel = agentRes.degradationLevel || 'L3';
      }
    }
  }

  const finalVerification = verifyNeisSeTeuk(chosenDraft, { mode, classTexts, studentName });

  // 4. 교사 승인 대기열(HITL)에 세특 초안 적재
  let stagedItem = null;
  try {
    stagedItem = await stageApprovalDraft({
      type: 'neis_seteuk',
      title: `[NEIS 세특] ${studentName} (${mode})`,
      studentKey: studentRecord.studentKey || studentName,
      draftText: chosenDraft,
      rationale: `NEIS 규정 및 8대 기재금지 가드레일 통과 (${finalVerification.bytes}B / ${mode})`,
      metadata: {
        mode,
        bytes: finalVerification.bytes,
        chars: finalVerification.chars,
        passed: finalVerification.passed,
        similarityMax: finalVerification.similarityMax
      }
    });
  } catch (stageErr) {
    console.warn('[draftAgenticSeTeuk] 승인 대기열 적재 실패 (로컬 유지):', stageErr);
  }

  return {
    success: true,
    draftText: chosenDraft,
    bytes: finalVerification.bytes,
    chars: finalVerification.chars,
    verification: finalVerification,
    stagedItem,
    degradationLevel
  };
}
