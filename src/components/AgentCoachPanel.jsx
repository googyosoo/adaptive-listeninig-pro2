import React, { useState } from 'react';
import { 
  Target, 
  Sparkles, 
  RotateCcw, 
  Volume2, 
  ChevronDown, 
  ChevronUp, 
  Play, 
  Lock, 
  Zap, 
  CheckCircle2, 
  AlertTriangle,
  Flame,
  Award,
  Activity,
  Headphones
} from 'lucide-react';

/**
 * 7대 소리-철자 불일치 음운 정보 메타데이터
 */
const PHONETIC_METADATA = {
  liaison_linking: { label: '연음 (Liaison)', color: '#0ea5e9', bg: 'bg-sky-50 text-sky-700 border-sky-300' },
  flap_t: { label: '플랩-T (Flapping)', color: '#10b981', bg: 'bg-emerald-50 text-emerald-700 border-emerald-300' },
  silent_letter: { label: '묵음 (Silent)', color: '#f59e0b', bg: 'bg-amber-50 text-amber-700 border-amber-300' },
  schwa_reduction: { label: '약모음 (Schwa)', color: '#ec4899', bg: 'bg-pink-50 text-pink-700 border-pink-300' },
  glottal_stop: { label: '성문음 (Glottal)', color: '#8b5cf6', bg: 'bg-purple-50 text-purple-700 border-purple-300' },
  palatalization: { label: '구개음화 (Palatal)', color: '#6366f1', bg: 'bg-indigo-50 text-indigo-700 border-indigo-300' },
  consonant_cluster_reduction: { label: '자음군 (Cluster)', color: '#14b8a6', bg: 'bg-teal-50 text-teal-700 border-teal-300' }
};

/**
 * 🎯 자율 청해 AI 코치 패널 (학생용 대시보드 및 결과 화면 위젯)
 * 
 * Props:
 * - mission: 오늘의 맞춤 미션 객체 { title, targetPhoneticTag, recommendedAccent, playbackRate, maxPlays, rationale, items }
 * - onStartMission: 미션 시작 콜백 함수
 * - studentProfile: 학생 프로필 정보 { goalExamTarget, phoneticMastery, recentAcousticClinic }
 * - phoneticStats: 7대 음운별 통계 점수 맵 { liaison_linking: 75, ... }
 * - dueReviewCount: 망각 주기에 도달한 복습 문항 수
 * - onOpenReviewQueue: 오답 복습 큐 진입 콜백 함수
 * - isLoading: 미션 생성 또는 로딩 상태
 */
export function AgentCoachPanel({
  mission = null,
  onStartMission = null,
  studentProfile = null,
  phoneticStats = {},
  dueReviewCount = 0,
  onOpenReviewQueue = null,
  isLoading = false
}) {
  const [clinicOpen, setClinicOpen] = useState(false);

  // D-Day 목표 시험 표시 텍스트 계산
  const targetExam = studentProfile?.goalExamTarget?.targetExam || '9월 모평 대비';
  const targetDDay = studentProfile?.goalExamTarget?.dDay;
  const dDayBadgeText = targetDDay !== null && targetDDay !== undefined
    ? `D-${targetDDay} ${targetExam}`
    : 'D-183 9월 모평 대비';

  // 미션 음운 태그 메타데이터 추출
  const tagKey = mission?.targetPhoneticTag || 'flap_t';
  const tagMeta = PHONETIC_METADATA[tagKey] || {
    label: tagKey,
    color: '#0ea5e9',
    bg: 'bg-sky-50 text-sky-700 border-sky-300'
  };

  // 음운별 점수 추출 (phoneticStats 우선, studentProfile 폴백)
  const masteryMap = phoneticStats && Object.keys(phoneticStats).length > 0
    ? phoneticStats
    : (studentProfile?.phoneticMastery || {});

  // 최근 음향 클리닉 내용어 평탄화 정보
  const flatPitchWarning = studentProfile?.recentAcousticClinic?.flatPitchWords || [
    'departure',
    'scheduled'
  ];

  return (
    <section className="skeuo-deck p-5 md:p-6 mb-6 transition-all duration-200">
      {/* 1. 상단 하드웨어 LCD 계기판 헤더 */}
      <header className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900 border border-emerald-500/40 text-emerald-400 font-mono text-xs shadow-inner">
            <span className="skeuo-led led-green-on animate-pulse" />
            <span className="tracking-wider font-semibold">AUTONOMOUS COACH ON</span>
          </div>
          <div>
            <h2 className="text-lg md:text-xl font-black text-slate-800 tracking-tight flex items-center gap-1.5">
              <span>🎯 자율 청해 AI 코치</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              소리 철자 불일치 7대 음운 규칙 기반 개인맞춤 트레이닝
            </p>
          </div>
        </div>

        {/* 수능 및 모평 D-Day 뱃지 */}
        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-bold text-xs shadow-xs">
          <Target className="w-4 h-4 text-amber-600 animate-spin-slow" />
          <span>{dDayBadgeText}</span>
        </div>
      </header>

      {/* 2. 오늘의 맞춤 실전 미션 카드 */}
      <div className="skeuo-inset p-4 md:p-5 mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider bg-slate-800 text-white">
              TODAY'S MISSION
            </span>
            <span className={`px-2.5 py-0.5 rounded-md text-xs font-bold border ${tagMeta.bg}`}>
              {tagMeta.label}
            </span>
          </div>

          {/* 재생 옵션 배지: 권장 억양 및 배속 */}
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200">
              <Headphones className="w-3.5 h-3.5 text-slate-500" />
              <span>{mission?.recommendedAccent || '미국, 영국 혼합 발화'}</span>
            </span>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-indigo-700 font-mono">
              {mission?.playbackRate ? `${mission.playbackRate}x 배속` : '1.0x 실전 배속'}
            </span>
          </div>
        </div>

        {/* 미션 제목 및 해설 */}
        <h3 className="text-base md:text-lg font-extrabold text-slate-900 mb-2 leading-snug">
          {mission?.title || '취약 음운 핀포인트 집중 실전 청해 미션'}
        </h3>
        <p className="text-xs md:text-sm text-slate-600 mb-3 leading-relaxed">
          {mission?.rationale || '최근 오답이 빈발한 연음 및 성문음 음운 변동 지점을 실전 대화 문맥에서 집중적으로 식별합니다.'}
        </p>

        {/* 실전 긴장감 유지 알림 (maxPlays Lock) */}
        <div className="flex items-center gap-2 text-xs text-amber-900 bg-amber-100/70 border border-amber-300/80 px-3 py-1.5 rounded-lg mb-4">
          <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <span className="font-medium">
            실전 긴장감 유지: 청취 기회 {mission?.maxPlays ?? 2}회 제한 잠금 (실전 수능 방송 조건 적용)
          </span>
        </div>

        {/* 원클릭 맞춤 실전 미션 시작 버튼 */}
        <button
          type="button"
          onClick={() => onStartMission && onStartMission(mission)}
          disabled={isLoading}
          className="skeuo-btn skeuo-btn-teal w-full py-3 px-4 rounded-xl font-extrabold text-sm md:text-base flex items-center justify-center gap-2 shadow-md hover:brightness-105 active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isLoading ? (
            <>
              <RotateCcw className="w-4 h-4 animate-spin" />
              <span>맞춤 실전 미션을 구성하고 있습니다...</span>
            </>
          ) : (
            <>
              <Zap className="w-4 h-4 text-yellow-300 fill-yellow-300" />
              <span>1클릭 맞춤 실전 미션 시작 ▶</span>
            </>
          )}
        </button>
      </div>

      {/* 3. 에빙하우스 망각 주기 도래 오답 복습 뱃지 및 액션 */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-100/90 border border-slate-200 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-orange-500/10 border border-orange-400/30 flex items-center justify-center text-orange-600">
            <Flame className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <span>에빙하우스 간격 반복 오답 복습</span>
              {dueReviewCount > 0 && (
                <span className="px-2 py-0.2 rounded-full bg-rose-500 text-white text-[11px] font-mono">
                  {dueReviewCount}건
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {dueReviewCount > 0
                ? '기억 소멸 임계치에 도달한 오답 문항이 있습니다. 지금 복습해 장기기억으로 고착하세요.'
                : '오늘 복습할 오답 문항이 모두 완결되었습니다. 훌륭합니다!'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenReviewQueue && onOpenReviewQueue()}
          disabled={dueReviewCount <= 0}
          className="skeuo-btn skeuo-btn-amber text-xs font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>오답 복습 바로가기 ↺</span>
        </button>
      </div>

      {/* 4. 접이식 소리-철자 불일치 & 음향 피치 클리닉 요약 */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white/70">
        <button
          type="button"
          onClick={() => setClinicOpen(prev => !prev)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50/80 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600" />
            <span className="text-xs md:text-sm font-bold text-slate-800">
              소리 철자 불일치 및 음향 피치 클리닉 정밀 진단
            </span>
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-500 font-medium">
            <span>{clinicOpen ? '접기' : '자세히 보기'}</span>
            {clinicOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {clinicOpen && (
          <div className="p-4 border-t border-slate-200 bg-slate-50/50 space-y-4 text-xs">
            {/* 내용어 평탄화 (Flat Pitch) 음향 경고 카드 */}
            <div className="p-3 rounded-lg bg-amber-50/80 border border-amber-200 text-amber-900">
              <div className="flex items-center gap-1.5 font-bold mb-1 text-amber-800">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>내용어 억양 평탄화(Flat Pitch) 감지 주의</span>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-800/90 mb-2">
                핵심 정보가 담긴 내용어 발화 시 피치 기복이 30Hz 미만으로 평탄화되어 원어민 기준 억양 대비 명료도가 떨어지는 현상이 감지되었습니다.
              </p>
              {flatPitchWarning.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-amber-900">취약 감지 단어:</span>
                  {flatPitchWarning.map((word, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-white border border-amber-300 font-mono text-amber-900 font-bold">
                      "{word}"
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 7대 음운 성취도 및 돌파 현황 그리드 */}
            <div>
              <div className="font-bold text-slate-700 mb-2 flex items-center justify-between">
                <span>7대 음운 규칙 성취 지표 (EMA 가중치 반영)</span>
                <span className="text-[11px] text-slate-400 font-normal">목표: 80% 이상 돌파</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {Object.entries(PHONETIC_METADATA).map(([key, meta]) => {
                  const score = typeof masteryMap[key] === 'number'
                    ? Math.round(masteryMap[key])
                    : 70;
                  const isBreakthrough = score >= 80;
                  const isStruggling = score < 65;

                  return (
                    <div key={key} className="p-2.5 rounded-lg bg-white border border-slate-200 shadow-2xs flex flex-col justify-between">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-slate-700">{meta.label}</span>
                        <div className="flex items-center gap-1 font-mono font-bold">
                          <span style={{ color: meta.color }}>{score}%</span>
                          {isBreakthrough && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px]">
                              돌파
                            </span>
                          )}
                          {isStruggling && (
                            <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 text-[10px]">
                              보완
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(5, score))}%`,
                            backgroundColor: meta.color
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default AgentCoachPanel;
