/**
 * 🏛️ NEIS 규정 준수 검증기 및 수능 듣기 평가 결정론적 가드레일 엔진 (pure JS)
 * Node.js (ESM) 및 브라우저 환경 100% 호환
 */

import { parseDialogueTurns, cleanDialogueSpeech } from '../utils/textTransforms.js';

/**
 * 🎯 7대 소리-철자 불일치 음운 규칙 표준 키
 */
export const PHONETIC_RULE_KEYS = [
  'liaison_linking',
  'flap_t',
  'silent_letter',
  'schwa_reduction',
  'glottal_stop',
  'palatalization',
  'consonant_cluster_reduction'
];

/**
 * 정규식 특수문자 이스케이프 헬퍼
 */
function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 1. 음운 카테고리 정규화 엔진
 * 레거시 카테고리(silent, flap, schwa, elision, linking, glottal, standard)를
 * 공식 7대 PHONETIC_RULE_KEYS 키 체계로 1:1 매핑하고 canonical 키는 보존합니다.
 */
export function normalizePhoneticCategory(raw) {
  if (!raw || typeof raw !== 'string') return 'standard';
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');

  // 이미 canonical 키인 경우
  if (PHONETIC_RULE_KEYS.includes(clean)) {
    return clean;
  }

  // 레거시 및 동의어 매핑
  const legacyMap = {
    silent: 'silent_letter',
    silent_letter: 'silent_letter',
    silent_letters: 'silent_letter',
    flap: 'flap_t',
    flap_t: 'flap_t',
    flapping: 'flap_t',
    flap_td: 'flap_t',
    schwa: 'schwa_reduction',
    schwa_reduction: 'schwa_reduction',
    syncope: 'schwa_reduction',
    elision: 'consonant_cluster_reduction',
    cluster: 'consonant_cluster_reduction',
    consonant_cluster: 'consonant_cluster_reduction',
    consonant_cluster_reduction: 'consonant_cluster_reduction',
    assimilation: 'consonant_cluster_reduction',
    palatalization: 'palatalization',
    palatal: 'palatalization',
    linking: 'liaison_linking',
    liaison: 'liaison_linking',
    liaison_linking: 'liaison_linking',
    glottal: 'glottal_stop',
    glottal_stop: 'glottal_stop',
    glottal_t: 'glottal_stop',
    standard: 'standard',
    phonics: 'standard',
    standard_phonics: 'standard'
  };

  return legacyMap[clean] || 'standard';
}

/**
 * 2. 교육부 공식 NEIS 바이트 계산기
 * - 한글 및 비ASCII 문자 (charCode > 127) = 3바이트
 * - 영문, 숫자, 공백, 기본 특수문자 (charCode <= 127) = 1바이트
 * - 내부 줄바꿈 (\r\n 또는 \n) = 2바이트
 * - 텍스트 끝 줄바꿈은 계산에서 제외
 */
export function calculateNeisBytes(text) {
  if (!text || typeof text !== 'string') {
    return { bytes: 0, chars: 0 };
  }

  // 텍스트 끝 개행 제거 (나이스 공식 규격: 끝 줄바꿈은 미포함)
  const trimmed = text.replace(/[\r\n]+$/, '');
  let bytes = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);

    if (code === 13) {
      // \r 다음에 \n이 오면 합쳐서 2바이트
      if (i + 1 < trimmed.length && trimmed.charCodeAt(i + 1) === 10) {
        bytes += 2;
        i++; // \n 스킵
      } else {
        bytes += 2;
      }
    } else if (code === 10) {
      // 단독 \n = 2바이트
      bytes += 2;
    } else if (code > 127) {
      // 한글 및 비ASCII = 3바이트
      bytes += 3;
    } else {
      // 영문, 숫자, 공백, 기본 부호 = 1바이트
      bytes += 1;
    }
  }

  return { bytes, chars: trimmed.length };
}

/**
 * 3. LLM 프롬프트 전송 전 학생 개인정보 및 원점수 마스킹 가드레일
 */
export function maskStudentPiiForPrompt(input) {
  if (!input || typeof input !== 'object') {
    return {
      maskedName: '해당 학생',
      achievementBand: '보통',
      maskedContext: ''
    };
  }

  const { studentName = '', accuracy, rawScore, text = '' } = input;

  // 원점수/정답률을 교육과정 역량 구간으로 치환
  let band = '보통(중위권 청해력)';
  const accNum = typeof accuracy === 'number' ? accuracy : (typeof rawScore === 'number' ? rawScore : 75);
  if (accNum >= 85) band = '우수(상위권 종합 청해력)';
  else if (accNum < 65) band = '기초(기본 발음 및 어휘 보완 필요)';

  let maskedText = String(text || '');
  if (studentName && studentName.trim()) {
    const nameRegex = new RegExp(escapeRegex(studentName.trim()), 'g');
    maskedText = maskedText.replace(nameRegex, '해당 학생');
  }

  // 점수 수치(XX점, 정답률 XX%, XX등급 등) 프롬프트 노출 방지 마스킹
  maskedText = maskedText
    .replace(/\b\d{1,3}\s*점\b/g, '[역량 도달]')
    .replace(/\b정답률\s*\d{1,3}%\b/g, `[${band}]`)
    .replace(/\b\d{1,3}%\b/g, '[학업 달성]')
    .replace(/\b\d\s*등급\b/g, '[성취 수준]');

  return {
    maskedName: '해당 학생',
    achievementBand: band,
    maskedText
  };
}

/**
 * 시험 출처 및 등급컷 등 원안 메타데이터 제거 정규식
 */
export const PROHIBITED_METADATA_REGEX = /(?:한국교육과정평가원|평가원|시[·\s]*도교육청|전국\s*16개\s*시[·\s]*도교육청|서울시교육청|경기도교육청|등급컷|1등급컷|2등급컷|3등급컷|정답률\s*[:\s]*\d+%?|20\d{2}학년도|20\d{2}년\s*\d+월(?:\s*전국연합학력평가)?)/gi;

/**
 * 4. 수능/모평 듣기 문항 결정론적 검증기 (Deterministic Listening Item Verifier)
 */
export function verifyListeningQuestion(item) {
  const errors = [];
  const warnings = [];

  if (!item || typeof item !== 'object') {
    return {
      passed: false,
      errors: ['문항 데이터가 올바른 객체 형태가 아닙니다.'],
      warnings: [],
      normalizedItem: null
    };
  }

  const normalized = { ...item };

  // 1. 객관식 5지선다 유효성 검사 (5개 필수, 공백 제외 고유 선택지)
  if (!Array.isArray(normalized.mcOptions) || normalized.mcOptions.length !== 5) {
    errors.push(`mcOptions는 반드시 5개의 선택지 배열이어야 합니다. (현재: ${normalized.mcOptions?.length || 0}개)`);
  } else {
    const trimmedOptions = normalized.mcOptions.map(o => String(o || '').trim());
    if (trimmedOptions.some(o => o.length === 0)) {
      errors.push('mcOptions 선택지 중 빈 문자열이 존재합니다.');
    }
    const uniqueOptions = new Set(trimmedOptions.map(o => o.toLowerCase()));
    if (uniqueOptions.size < 5) {
      errors.push('mcOptions 선택지 간에 중복된 내용이 존재합니다.');
    }
    normalized.mcOptions = trimmedOptions;
  }

  // 2. mcAnswerIndex 검사 (0~4 정수)
  if (!Number.isInteger(normalized.mcAnswerIndex) || normalized.mcAnswerIndex < 0 || normalized.mcAnswerIndex > 4) {
    errors.push(`mcAnswerIndex는 0부터 4 사이의 정수여야 합니다. (현재: ${normalized.mcAnswerIndex})`);
  }

  // 3. saBlankWord 검사 (단일 영단어 및 본문 실존 여부)
  const rawBlank = String(normalized.saBlankWord || '').trim();
  const rawTranscript = String(normalized.transcript || '').trim();

  if (!rawBlank) {
    errors.push('saBlankWord 딕테이션 빈칸 단어가 지정되지 않았습니다.');
  } else if (/\s/.test(rawBlank)) {
    errors.push(`saBlankWord는 단 1개의 영어 단어여야 합니다. (현재: '${rawBlank}')`);
  } else if (!/^[a-zA-Z]+(-[a-zA-Z]+)?$/i.test(rawBlank)) {
    warnings.push(`saBlankWord에 알파벳 이외의 문자가 포함되어 있습니다: '${rawBlank}'`);
  }

  if (rawBlank && rawTranscript) {
    const wordBoundaryRegex = new RegExp(`\\b${escapeRegex(rawBlank)}\\b`, 'i');
    if (!wordBoundaryRegex.test(rawTranscript)) {
      errors.push(`saBlankWord ('${rawBlank}') 단어가 대본(transcript) 본문에 단어 경계로 존재하지 않습니다.`);
    }
  }

  // 4. saQuestion 빈칸 마스크 검사
  const rawSaQ = String(normalized.saQuestion || '').trim();
  if (!rawSaQ) {
    errors.push('saQuestion 딕테이션 문제가 비어 있습니다.');
  } else if (!/_{3,}|\[_{3,}\]/.test(rawSaQ)) {
    errors.push("saQuestion에 빈칸 마스크('____' 또는 '______')가 포함되어 있지 않습니다.");
  }

  // 5. 화자 대화/독백 구조 및 지문(Stage Directions) 검증
  const isDialogue = normalized.type === 'dialogue';
  const isMonologue = normalized.type === 'monologue';

  // 괄호 지문 및 발화 태도 묘사 검사
  const stageDirectionRegex = /[\(（\[【〔<\{][^\)）\]】〕>\}\n]*[\)）\]】〕>\}\n]|\b(smilingly|cheerfully|laughing|happily|excitedly|angrily|softly|calmly|surprised|sighs|chuckles|giggles|whispers|clears\s+throat|pauses?|hesitates?|groans?|yawns?)\b/i;
  if (stageDirectionRegex.test(rawTranscript)) {
    warnings.push('대본(transcript)에 괄호 지문이나 연기 태도 묘사가 포함되어 순수 발화로 정제했습니다.');
  }

  // 순수 대사로 정제
  const parsedTurns = parseDialogueTurns(rawTranscript, isMonologue);

  if (isDialogue) {
    if (parsedTurns.length < 2) {
      errors.push(`대화형 문항(type: 'dialogue')은 최소 2턴 이상의 남녀 대화여야 합니다. (현재: ${parsedTurns.length}턴)`);
    } else {
      // 남/녀 1:1 교차 검사
      for (let i = 0; i < parsedTurns.length - 1; i++) {
        if (parsedTurns[i].speaker === parsedTurns[i + 1].speaker) {
          warnings.push(`대화 턴 ${i + 1}과 ${i + 2}에서 동일 화자('${parsedTurns[i].speaker}')가 연속 발화했습니다.`);
          break;
        }
      }
    }
  } else if (isMonologue) {
    if (parsedTurns.length === 0) {
      errors.push("독백형 문항(type: 'monologue')의 발화 대사가 비어 있습니다.");
    }
  }

  // 6. 음운 규칙 키 정규화 및 검증
  const origPhonetic = normalized.phoneticTrapType || normalized.phoneticRule;
  const canonicalPhonetic = normalizePhoneticCategory(origPhonetic);
  normalized.phoneticTrapType = canonicalPhonetic;

  if (!PHONETIC_RULE_KEYS.includes(canonicalPhonetic)) {
    warnings.push(`음운 규칙('${origPhonetic}')이 7대 표준 키에 속하지 않아 '${canonicalPhonetic}'(으)로 분류되었습니다.`);
  }

  // 7. 시험 출처 및 등급컷 메타데이터 검출 및 자동 제거
  ['transcript', 'mcQuestion', 'translation', 'saQuestion'].forEach(field => {
    if (normalized[field] && PROHIBITED_METADATA_REGEX.test(normalized[field])) {
      warnings.push(`[${field}] 필드에 기출 출처 또는 등급컷 메타데이터가 검출되어 자동 제거되었습니다.`);
      normalized[field] = normalized[field].replace(PROHIBITED_METADATA_REGEX, '').trim();
    }
  });

  // 8. 숫자/금액 계산 문항 검산 로직
  const stdType = String(normalized.standardType || '');
  if (stdType.includes('숫자') || stdType.includes('금액') || String(normalized.mcQuestion || '').includes('지불')) {
    const hasNumbersInTranscript = /\$\s*\d+|\d+\s*달러|\d+\s*percent|\d+\s*%/i.test(rawTranscript);
    const hasNumbersInOptions = (normalized.mcOptions || []).some(o => /\$|\d+/.test(o));
    if (!hasNumbersInTranscript || !hasNumbersInOptions) {
      warnings.push("숫자/금액 계산 문항이지만 대본이나 선택지에 명확한 숫자 또는 가격 수치가 부족합니다.");
    }
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    normalizedItem: normalized
  };
}

/**
 * 8대 NEIS 학교생활기록부 세특 기재금지 정규식 모음
 */
export const NEIS_PROHIBITION_RULES = [
  {
    code: 'PROHIBIT_01_LANGUAGE_TEST',
    name: '공인어학시험',
    regex: /\b(?:TOEIC|TOEFL|TEPS|JLPT|HSK|OPIc|OPIC|SAT|AP|ACT|FLEX|IELTS|G-TELP)\b|(?:토익|토플|텝스|오픽|아이엘츠|지텔프)(?:에서|를|의|시험|성적)?/i,
    description: '공인어학시험 명칭 및 성적 서술 금지'
  },
  {
    code: 'PROHIBIT_02_OUTSIDE_AWARD',
    name: '교외 대회 및 수상 실적',
    // '동상' 오탐 방지: 조각상, 청동상, 기념 동상 제외
    regex: /(?:교외\s*대회|교외\s*수상|올림피아드|경시대회|인증시험|공모전|수상\s*경력|금상|은상|대상|우수상|장려상|입상)|(?<!청|조각|기념\s*)동상(?!을\s*(?:제작|관람|조각|형상화))/i,
    description: '교외 대회, 올림피아드, 공모전 및 수상 경력 서술 금지'
  },
  {
    code: 'PROHIBIT_03_PAPER_PUBLICATION',
    name: '논문 및 출판물',
    regex: /(?:소논문|논문|학술지|저널|도서\s*출간|출판|특허|R\s*&\s*E|R&E|연구\s*보고서\s*등재)/i,
    description: '논문, 학술지 등재, 특허 출원, 도서 출간 서술 금지'
  },
  {
    code: 'PROHIBIT_04_EXTERNAL_INSTITUTION',
    name: '외부 기관 및 대학교명',
    // 일반 명사 '대학' 단독(예: '대학 수준', '대학 진학')은 허용하되 특정 대학명 및 사설기관 매칭
    regex: /(?:서울대|연세대|고려대|카이스트|포항공대|하버드|MIT|Oxford|Stanford|옥스퍼드|스탠퍼드|[가-힣]{2,}대학교?|사설\s*어학원|어학원|사설\s*기관|영재\s*교육원|영재원)/i,
    description: '특정 대학교명, 사설 어학원 및 영재교육원 서술 금지'
  },
  {
    code: 'PROHIBIT_05_SCORES_AND_RANKS',
    name: '모의고사 및 석차 성적',
    regex: /(?:수능|대학수학능력시험|모의고사|학력평가\s*(?:성적|점수)|\b\d+\s*등급\b|전교\s*\d+\s*등|석차|백분위|\b\d{1,3}\s*점\b|\b\d{1,3}\s*%\b|원점수)/i,
    description: '수능, 모의고사, 등급, 석차, 백분위 및 점수 수치 서술 금지'
  },
  {
    code: 'PROHIBIT_06_COMMERCIAL_BRAND',
    name: '상용 플랫폼 및 브랜드',
    regex: /\b(?:ChatGPT|GPT|YouTube|Papago|Naver|Google|Gemini|Upstage)\b|(?:챗GPT|유튜브|파파고|네이버|구글|제미나이|업스테이지|호랭이닷컴)/i,
    description: '특정 상용 플랫폼, 생성형 AI 및 검색엔진 브랜드 기재 금지'
  },
  {
    code: 'PROHIBIT_07_SOCIOECONOMIC_STATUS',
    name: '사회·경제적 지위 암시',
    regex: /(?:부모님?|아버지|어머니|친인척|교수님?|의사|판사|검사|변호사|법조인|고위\s*공직자|CEO|대표이사|임원)\s*(?:의|인|이신|직업|지위|배경|영향)/,
    description: '부모 및 친인척의 직업, 지위 암시 서술 금지'
  },
  {
    code: 'PROHIBIT_08_STUDENT_SUBJECT_START',
    name: '학생 이름 주어 시작',
    // 문두에 학생 성명+은/는/이/가 또는 '해당 학생은/는' 시작 탐지
    regex: /^(?:[가-힣]{2,4}|해당\s*학생|위\s*학생)(?:은|는|이|가)\s+/u,
    description: "문장 첫머리에 '학생 이름 + 은/는/이/가' 서술 금지 (구체적 활동 내용으로 시작)"
  }
];

/**
 * 문자열 트라이그램 집합 생성
 */
function createTrigramSet(str) {
  const clean = String(str || '').replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i <= clean.length - 3; i++) {
    set.add(clean.substring(i, i + 3));
  }
  return set;
}

/**
 * 트라이그램 자카드 유사도 계산 (0.0 ~ 1.0)
 */
export function calculateTrigramJaccard(strA, strB) {
  const setA = createTrigramSet(strA);
  const setB = createTrigramSet(strB);

  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }

  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * 5. NEIS 세특 규정 준수 및 바이트 정밀 검증기 (Dual Compliance Guardrail)
 */
export function verifyNeisSeTeuk(text, { mode = '1500B', classTexts = [], studentName = '' } = {}) {
  const violations = [];
  const warnings = [];

  const raw = String(text || '').trim();
  const { bytes, chars } = calculateNeisBytes(raw);

  // 1. 바이트 상한 및 권장 규격 검증
  if (mode === '300B') {
    if (bytes > 300) {
      violations.push(`NEIS 300바이트 상한 초과: 현재 ${bytes}바이트 (${bytes - 300}바이트 초과)`);
    } else if (bytes < 180) {
      warnings.push(`300B 권장 규격(250~300B)보다 짧습니다 (현재 ${bytes}바이트).`);
    }
  } else if (mode === '1500B') {
    if (bytes > 1500) {
      violations.push(`NEIS 1500바이트 상한 초과: 현재 ${bytes}바이트 (${bytes - 1500}바이트 초과)`);
    } else if (bytes < 1350) {
      warnings.push(`1500B 안전 권장 분량(1,350~1,480B)보다 다소 부족합니다 (현재 ${bytes}바이트).`);
    } else if (bytes > 1480 && bytes <= 1500) {
      warnings.push(`1500B 상한 임계치(1,480B 초과)에 근접했습니다 (현재 ${bytes}바이트). 나이스 입력 시 주의하세요.`);
    }
  }

  // 2. 8대 기재금지 정규식 전수 점검
  for (const rule of NEIS_PROHIBITION_RULES) {
    // 8번 규칙: 특정 학생 이름이 주어진 경우 해당 이름 주어 검사 강화
    if (rule.code === 'PROHIBIT_08_STUDENT_SUBJECT_START') {
      if (studentName && studentName.trim()) {
        const customNameRegex = new RegExp(`^\\s*${escapeRegex(studentName.trim())}(?:은|는|이|가)\\s+`, 'u');
        if (customNameRegex.test(raw)) {
          violations.push(`[${rule.name}] 문두에 학생 성명('${studentName}') 주어 서술이 발견되었습니다.`);
          continue;
        }
      }
      // 일반 주어 시작 정규식
      if (rule.regex.test(raw)) {
        violations.push(`[${rule.name}] 문장 서두에 학생을 지칭하는 주어가 위치했습니다. 구체적 활동명으로 시작하세요.`);
      }
      continue;
    }

    // 4번 규칙: 대학교명 특수 처리 (일반 명사 '대학' 단독 허용)
    if (rule.code === 'PROHIBIT_04_EXTERNAL_INSTITUTION') {
      const match = raw.match(rule.regex);
      if (match) {
        const matchedWord = match[0];
        // 단독 '대학' 또는 '대학교' 일반명사 제외
        if (matchedWord !== '대학' && matchedWord !== '대학교') {
          violations.push(`[${rule.name}] 허용되지 않는 기관 또는 대학명('${matchedWord}')이 검출되었습니다.`);
        }
      }
      continue;
    }

    // 일반 금지 규칙
    const match = raw.match(rule.regex);
    if (match) {
      violations.push(`[${rule.name}] 기재 금지 표현('${match[0]}')이 검출되었습니다. (${rule.description})`);
    }
  }

  // 3. 공식 관찰자 시점 종결형 어미 검증
  // 올바른 종결: ~함., ~음., ~임., ~보임., ~확인함., ~드러냄.
  const informalEndingRegex = /(?:합니다|입니다|해요|하였다|했다|이다|한다)\.\s*$/;
  if (informalEndingRegex.test(raw)) {
    warnings.push("세특 종결 어미는 '~함', '~음', '~임', '~보임' 등 객관적 관찰자 시점의 명사형 격식체 종결을 권장합니다.");
  }

  // 4. 학급 내 타 학생 세특과의 문장 유사도 검증 (템플릿 복제 방지, 기준 0.72)
  let maxSimilarity = 0;
  let mostSimilarIndex = -1;

  if (Array.isArray(classTexts) && classTexts.length > 0) {
    for (let i = 0; i < classTexts.length; i++) {
      const otherText = classTexts[i];
      if (!otherText || otherText === raw) continue;
      const sim = calculateTrigramJaccard(raw, otherText);
      if (sim > maxSimilarity) {
        maxSimilarity = sim;
        mostSimilarIndex = i;
      }
    }

    if (maxSimilarity >= 0.72) {
      violations.push(`학급 내 타 학생 세특 문구와의 자카드 유사도가 너무 높습니다 (${Math.round(maxSimilarity * 100)}% 일치, 기준: 72% 미만). 차별화된 관찰 기록으로 작성하세요.`);
    } else if (maxSimilarity >= 0.55) {
      warnings.push(`학급 내 다른 학생 문구와 유사도(${Math.round(maxSimilarity * 100)}%)가 다소 높습니다. 문장 구성을 다양화하세요.`);
    }
  }

  return {
    passed: violations.length === 0,
    bytes,
    chars,
    violations,
    warnings,
    similarityMax: Math.round(maxSimilarity * 1000) / 1000
  };
}
