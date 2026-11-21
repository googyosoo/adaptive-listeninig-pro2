import React, { useState, useMemo } from 'react';
import { 
  Users, 
  Activity, 
  FileText, 
  Database, 
  CheckCircle2, 
  AlertTriangle, 
  Copy, 
  Check, 
  RefreshCw, 
  Send, 
  ShieldCheck, 
  Sliders, 
  Layers, 
  AlertCircle, 
  Sparkles,
  ArrowRight,
  Flame,
  XCircle,
  HelpCircle
} from 'lucide-react';
import { calculateNeisBytes, verifyNeisSeTeuk, NEIS_PROHIBITION_RULES } from '../services/verifiers.js';
import { getStoredFirebaseConfig } from '../services/firebase.js';

/**
 * 기본 진단 모둠 트랙 프리셋 (낙인 효과 방지를 위해 음운 및 전략 관심사 중심 명명)
 */
const DEFAULT_DIAGNOSTIC_GROUPS = [
  {
    id: 'grp_track_uk_liaison',
    title: '영국식 연음 집중 공략 트랙',
    trackCode: 'UK_LIAISON',
    badgeColor: 'border-sky-300 bg-sky-50 text-sky-800',
    accent: '영국식 (RP/Estuary)',
    phoneticTarget: '자음 뒤 모음 연음 (Liaison)',
    studentCount: 6,
    sampleStudents: ['2반 김*우', '3반 박*진', '1반 최*서', '4반 이*혁 외 2명'],
    rationale: '자음 뒤 모음 결합 시 영국식 비모음화 및 성문음화로 인한 청취 식별률 보완',
    prescriptions: ['영국식 발화 연음 딕테이션 3문항', '재생 배속 0.95x', '청취 2회 제한']
  },
  {
    id: 'grp_track_math_numbers',
    title: '숫자 및 금액 연산 청취 트랙',
    trackCode: 'MATH_NUMBERS',
    badgeColor: 'border-emerald-300 bg-emerald-50 text-emerald-800',
    accent: '미국식 표준 (GA)',
    phoneticTarget: '금액 계산 및 수치 대조',
    studentCount: 5,
    sampleStudents: ['1반 이*민', '4반 정*원', '2반 강*호 외 2명'],
    rationale: '할인율, 단위 가격, 환율 등 복합 조건 연산 문항의 정보 누락 방지',
    prescriptions: ['금액 계산 전용 실전 3문항', '숫자 메모 비계 템플릿 제공', '단어 힌트 지원']
  },
  {
    id: 'grp_track_flap_glottal',
    title: '플랩-T 및 성문 파열음 인지 트랙',
    trackCode: 'FLAP_GLOTTAL',
    badgeColor: 'border-amber-300 bg-amber-50 text-amber-800',
    accent: '미국, 영국 복합',
    phoneticTarget: '플랩-T 및 성문음 (Glottal Stop)',
    studentCount: 8,
    sampleStudents: ['2반 최*혁', '5반 강*서', '3반 윤*준', '1반 장*아 외 4명'],
    rationale: '모음 사이 /t/, /d/ 유음화와 성문 폐쇄로 인한 철자-소리 불일치 극복',
    prescriptions: ['플랩-T 고난도 딕테이션 4문항', '음향 피치 억양 비교 시각화', '1.0x 배속']
  },
  {
    id: 'grp_track_schwa_silent',
    title: '고난도 약모음 및 묵음 식별 트랙',
    trackCode: 'SCHWA_SILENT',
    badgeColor: 'border-purple-300 bg-purple-50 text-purple-800',
    accent: '호주, 미국 복합',
    phoneticTarget: '약모음(Schwa) 및 묵음(Silent Letter)',
    studentCount: 4,
    sampleStudents: ['3반 윤*호', '1반 조*은 외 2명'],
    rationale: '기능어의 극단적 축약 현상과 철자상 묵음 단어의 청취 혼선 방지',
    prescriptions: ['약모음 식별 훈련 3문항', '문장 프레임워크 힌트', '청취 기회 2회']
  }
];

/**
 * 기본 Class Pulse 실시간 이상징후 프리셋
 */
const DEFAULT_CLASS_PULSE_ALERTS = [
  {
    id: 'pulse_alert_1',
    severity: '긴급',
    severityColor: 'bg-rose-50 text-rose-800 border-rose-300',
    classKey: '2학년 3반',
    dropRate: '18%p 급락',
    title: '연음(Liaison) 청취 정답률 38%로 전주 대비 급락',
    description: '문항 6번, 12번 연음 구간에서 연속 오답이 55% 집중되어 맞춤 보강이 요구됩니다.',
    recommendedTrack: '영국식 연음 집중 공략 트랙'
  },
  {
    id: 'pulse_alert_2',
    severity: '경고',
    severityColor: 'bg-amber-50 text-amber-800 border-amber-300',
    classKey: '2학년 1반',
    dropRate: '오답률 62% 밀집',
    title: '플랩-T 및 성문 파열음 함정 문항 집단 오답 감지',
    description: '수능 14번 유형 변형 문항에서 발화 속도 1.1배속 시 오답 빈도가 급증했습니다.',
    recommendedTrack: '플랩-T 및 성문 파열음 인지 트랙'
  },
  {
    id: 'pulse_alert_3',
    severity: '주의',
    severityColor: 'bg-blue-50 text-blue-800 border-blue-300',
    classKey: '2학년 4반',
    dropRate: '격차 22%p',
    title: '영국식 억양 문항 오답률 45% (미국식 대비 격차 심화)',
    description: '호주식, 영국식 억양 발화자가 등장하는 대화에서 세부 정보 파악 실패율이 높습니다.',
    recommendedTrack: '영국식 연음 집중 공략 트랙'
  }
];

/**
 * 교사용 AI 코파일럿 대시보드 컴포넌트
 * 
 * Props:
 * - approvalQueue: 세특 및 과제 승인 대기열 배열
 * - onResolveItem: 승인 또는 반려 콜백 함수 (id, { status, editedText })
 * - classPulseAlerts: 학급별 이상징후 알림 배열
 * - diagnosticGroups: 진단 모둠 목록 배열
 * - onApplyGroupIntervention: 진단 모둠 과제 일괄 배포 승인 콜백 (group)
 * - onSaveFirebaseConfig: Firebase 설정 저장 콜백 (configString)
 * - onFlushOutbox: 오프라인 Outbox 수동 동기화 플러시 콜백
 * - isFirebaseConnected: Firebase 실시간 연결 여부 (boolean)
 * - outboxCount: Outbox 대기 건수 (number)
 */
export function TeacherAgentCopilotPanel({
  approvalQueue = [],
  onResolveItem = null,
  classPulseAlerts = [],
  diagnosticGroups = [],
  onApplyGroupIntervention = null,
  onSaveFirebaseConfig = null,
  onFlushOutbox = null,
  isFirebaseConnected = false,
  outboxCount = 0
}) {
  const [activeTab, setActiveTab] = useState('pulse'); // pulse | groups | approval | firebase
  const [copiedId, setCopiedId] = useState(null);
  const [isFlushing, setIsFlushing] = useState(false);
  const [flushMessage, setFlushMessage] = useState(null);

  // 세특 편집 상태 맵 { [itemId]: editedText }
  const [editedTexts, setEditedTexts] = useState({});
  // 세특 바이트 검증 모드 맵 { [itemId]: '1500B' | '300B' }
  const [byteModes, setByteModes] = useState({});

  // 모둠 과제 승인 상태 맵 { [groupId]: boolean }
  const [assignedGroups, setAssignedGroups] = useState({});

  // Firebase Config 입력 상태
  const [firebaseConfigText, setFirebaseConfigText] = useState(() => {
    const stored = getStoredFirebaseConfig();
    return stored ? JSON.stringify(stored, null, 2) : '';
  });
  const [configSaveStatus, setConfigSaveStatus] = useState(null);

  // 이상징후 및 모둠 데이터 병합 (props 우선, fallback 기본값)
  const pulseAlertsToRender = classPulseAlerts.length > 0 ? classPulseAlerts : DEFAULT_CLASS_PULSE_ALERTS;
  const groupsToRender = diagnosticGroups.length > 0 ? diagnosticGroups : DEFAULT_DIAGNOSTIC_GROUPS;

  // 세특 승인 대기 목록 (pending 상태 필터링)
  const pendingApprovals = useMemo(() => {
    if (!Array.isArray(approvalQueue) || approvalQueue.length === 0) {
      // 샘플 세특 1건 제공 (교사가 즉시 기능을 체험할 수 있도록 구성)
      return [
        {
          id: 'demo_seteuk_1',
          type: 'neis_seteuk',
          studentKey: '2학년 3반 14번 김민우',
          studentName: '김민우',
          title: '2학년 3반 14번 김민우 영어 세특 초안',
          mode: '1500B',
          draftText: '교과 수업 중 소리 철자 불일치 현상에 주목하여 연음 및 플랩-T 음운 변동 규칙을 체계적으로 분석함. 원어민 발화 억양 피치 분석 활동에서 내용어의 주파수 굴곡을 면밀히 관찰하고, 억양 평탄화 지점을 스스로 교정하여 듣기 정확도를 비약적으로 향상시킴. 모둠 활동에서는 영국식 억양과 미국식 억양의 음운적 차이를 동료들에게 논리적으로 설명하며 상호 피드백을 주도하는 등 협력적 학업 역량을 발휘함.',
          status: 'pending',
          createdAt: new Date().toISOString()
        }
      ];
    }
    return approvalQueue.filter(item => item.status === 'pending');
  }, [approvalQueue]);

  // 클립보드 복사 및 승인 처리 핸들러
  const handleApproveAndCopy = async (item) => {
    const currentText = editedTexts[item.id] !== undefined ? editedTexts[item.id] : (item.draftText || item.content || '');
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(currentText);
      }
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2500);

      if (typeof onResolveItem === 'function') {
        onResolveItem(item.id, {
          status: 'approved',
          editedText: currentText,
          approvedBy: 'teacher'
        });
      }
    } catch (err) {
      console.warn('[TeacherAgentCopilotPanel] 클립보드 복사 실패:', err);
    }
  };

  // 반려 처리 핸들러
  const handleReject = (item) => {
    if (typeof onResolveItem === 'function') {
      onResolveItem(item.id, {
        status: 'rejected',
        approvedBy: 'teacher'
      });
    }
  };

  // 모둠 과제 HITL 배포 승인 핸들러
  const handleApproveGroup = (group) => {
    setAssignedGroups(prev => ({ ...prev, [group.id]: true }));
    if (typeof onApplyGroupIntervention === 'function') {
      onApplyGroupIntervention(group);
    }
  };

  // Firebase 수동 동기화 플러시 핸들러
  const handleManualFlush = async () => {
    if (!onFlushOutbox) return;
    setIsFlushing(true);
    setFlushMessage(null);
    try {
      const res = await onFlushOutbox();
      const count = res?.flushedCount ?? 0;
      setFlushMessage(`성공적으로 ${count}건의 대기 데이터를 동기화했습니다.`);
    } catch (err) {
      setFlushMessage(`동기화 중 오류가 발생했습니다: ${err.message}`);
    } finally {
      setIsFlushing(false);
      setTimeout(() => setFlushMessage(null), 3500);
    }
  };

  // Firebase 설정 저장 핸들러
  const handleSaveConfig = () => {
    if (!firebaseConfigText.trim()) {
      setConfigSaveStatus({ success: false, message: '설정 JSON 문자열을 입력하세요.' });
      return;
    }
    try {
      const parsed = JSON.parse(firebaseConfigText);
      if (!parsed.apiKey || !parsed.projectId) {
        setConfigSaveStatus({ success: false, message: 'apiKey와 projectId가 포함된 올바른 Firebase 설정이어야 합니다.' });
        return;
      }
      if (typeof onSaveFirebaseConfig === 'function') {
        onSaveFirebaseConfig(parsed);
      }
      setConfigSaveStatus({ success: true, message: 'Firebase 설정이 성공적으로 저장되고 연결되었습니다.' });
      setTimeout(() => setConfigSaveStatus(null), 3000);
    } catch (err) {
      setConfigSaveStatus({ success: false, message: `JSON 파싱 오류: ${err.message}` });
    }
  };

  return (
    <div className="skeuo-deck p-5 md:p-6 mb-8 text-slate-800">
      {/* 대시보드 헤더 */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2 py-0.5 rounded bg-indigo-900 text-white font-mono font-bold text-xs uppercase tracking-wider">
              TEACHER COPILOT v2.5
            </span>
            <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white border border-slate-200">
              <span className={`skeuo-led ${isFirebaseConnected ? 'led-green-on animate-pulse' : 'led-amber-on'}`} />
              <span>{isFirebaseConnected ? '클라우드 실시간 연동' : '로컬 오프라인 보호'}</span>
            </div>
          </div>
          <h2 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <span>교사용 AI 에이전트 코파일럿</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            학급 청해 이상징후 감지, 진단 모둠 원클릭 배정, NEIS 8대 금지 규정 검증 및 세특 승인
          </p>
        </div>

        {/* 탭 네비게이션 버튼 그룹 */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/80 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('pulse')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
              activeTab === 'pulse'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Class Pulse</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('groups')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
              activeTab === 'groups'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>진단 모둠 배정</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('approval')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 relative ${
              activeTab === 'approval'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>NEIS 세특 승인</span>
            {pendingApprovals.length > 0 && (
              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] flex items-center justify-center font-mono font-bold">
                {pendingApprovals.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('firebase')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
              activeTab === 'firebase'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>하이브리드 동기화</span>
            {outboxCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-mono">
                {outboxCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* =========================================================================
          탭 1: Class Pulse 실시간 이상징후
      ========================================================================= */}
      {activeTab === 'pulse' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-rose-600" />
              <h3 className="text-sm md:text-base font-extrabold text-slate-900">
                학급별 실시간 청해 이상징후 (정답률 15%p 이상 급락 감지)
              </h3>
            </div>
            <span className="text-xs text-slate-500 font-medium">최근 24시간 제출 데이터 분석</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {pulseAlertsToRender.map((alert) => (
              <div
                key={alert.id}
                className="skeuo-inset p-4 rounded-xl flex flex-col justify-between hover:border-slate-400 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-800 text-white">
                      {alert.classKey}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-xs font-extrabold border ${alert.severityColor}`}>
                      {alert.severity} ({alert.dropRate})
                    </span>
                  </div>

                  <h4 className="text-sm font-bold text-slate-900 mb-1.5 leading-snug">
                    {alert.title}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed mb-3">
                    {alert.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-200/80 flex items-center justify-between text-xs">
                  <span className="text-indigo-700 font-semibold truncate">
                    추천: {alert.recommendedTrack}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('groups')}
                    className="text-indigo-600 hover:text-indigo-900 font-bold flex items-center gap-1 shrink-0 ml-2"
                  >
                    <span>모둠 배정</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex items-start gap-2.5 text-xs text-blue-900">
            <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>에이전틱 자율 개입 가이드:</strong> 정답률 급락이 관측된 학급에는 취약 음운 딕테이션 핀포인트 보강 과제를 권장합니다. '진단 모둠 배정' 탭에서 학생별 맞춤 트랙을 원클릭으로 일괄 승인 배포할 수 있습니다.
            </p>
          </div>
        </section>
      )}

      {/* =========================================================================
          탭 2: 진단 모둠(Diagnostic Groups) 편성 및 원클릭 배정
      ========================================================================= */}
      {activeTab === 'groups' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm md:text-base font-extrabold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-600" />
                <span>진단 모둠 편성 및 맞춤 과제 원클릭 배정 (HITL)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                능력 중심 낙인 효과를 방지하기 위해 상중하 성적 라벨을 배제하고 음운 및 전략 관심사 트랙으로 구성합니다.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-600">
              총 4개 특화 트랙 편성됨
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groupsToRender.map((group) => {
              const isAssigned = !!assignedGroups[group.id];

              return (
                <div key={group.id} className="skeuo-inset p-4 md:p-5 rounded-xl flex flex-col justify-between">
                  <div>
                    {/* 트랙 헤더 */}
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className={`px-2.5 py-0.5 rounded-md text-xs font-extrabold border ${group.badgeColor || 'border-slate-300 bg-white text-slate-800'}`}>
                        {group.title}
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-600">
                        대상 학생: {group.studentCount}명
                      </span>
                    </div>

                    {/* 진단 사유 및 타깃 음운 */}
                    <p className="text-xs text-slate-700 leading-relaxed mb-3">
                      <strong>진단 근거:</strong> {group.rationale}
                    </p>

                    {/* 대상 학생 샘플 칩 */}
                    {group.sampleStudents && (
                      <div className="mb-3">
                        <div className="text-[11px] font-semibold text-slate-500 mb-1">편성 학생:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {group.sampleStudents.map((st, i) => (
                            <span key={i} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-700">
                              {st}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 처방 구성 요약 */}
                    <div className="p-2.5 rounded-lg bg-white/80 border border-slate-200 text-xs mb-4">
                      <span className="font-bold text-slate-800 block mb-1">자동 처방 패키지:</span>
                      <ul className="list-disc list-inside space-y-0.5 text-slate-600 text-[11px]">
                        {(group.prescriptions || []).map((p, idx) => (
                          <li key={idx}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* 승인 배포 버튼 */}
                  <button
                    type="button"
                    onClick={() => handleApproveGroup(group)}
                    disabled={isAssigned}
                    className={`skeuo-btn w-full py-2.5 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                      isAssigned
                        ? 'bg-emerald-100 border-emerald-300 text-emerald-800 cursor-default shadow-none'
                        : 'skeuo-btn-teal text-white shadow-xs hover:brightness-105 active:scale-[0.99]'
                    }`}
                  >
                    {isAssigned ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span>✓ 배포 승인 완료 (학생 대시보드 반영됨)</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>모둠 과제 배포 승인 (HITL) ▶</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* =========================================================================
          탭 3: NEIS 세특 승인 대기열 (Approval Queue)
      ========================================================================= */}
      {activeTab === 'approval' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm md:text-base font-extrabold text-slate-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-indigo-600" />
                <span>NEIS 세특 승인 대기열 및 8대 금지 규정 검증기</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                교육부 학교생활기록부 기재요령 준수 여부를 기계적으로 검증하고 교사의 검토를 거쳐 최종 승인합니다.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-300 text-xs font-bold text-amber-900">
              승인 대기: {pendingApprovals.length}건
            </span>
          </div>

          {pendingApprovals.length === 0 ? (
            <div className="p-8 text-center bg-slate-50 rounded-xl border border-slate-200">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-800">모든 세특 초안이 승인 처리되었습니다.</p>
              <p className="text-xs text-slate-500 mt-1">새로운 학생 평가 기록이 제출되면 대기열에 자동 적재됩니다.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {pendingApprovals.map((item) => {
                const currentMode = byteModes[item.id] || item.mode || '1500B';
                const currentText = editedTexts[item.id] !== undefined
                  ? editedTexts[item.id]
                  : (item.draftText || item.content || '');

                // NEIS 정밀 바이트 계산
                const { bytes, chars } = calculateNeisBytes(currentText);
                const maxBytes = currentMode === '300B' ? 300 : 1500;
                const bytePercent = Math.min(100, Math.round((bytes / maxBytes) * 100));

                // 8대 기재금지 검증 실행
                const verifyResult = verifyNeisSeTeuk(currentText, {
                  mode: currentMode,
                  studentName: item.studentName || ''
                });

                const isOverLimit = bytes > maxBytes;
                const isOptimal = currentMode === '1500B'
                  ? (bytes >= 1350 && bytes <= 1480)
                  : (bytes >= 200 && bytes <= 300);

                const hasViolations = verifyResult.violations && verifyResult.violations.length > 0;
                const isCopied = copiedId === item.id;

                return (
                  <div key={item.id} className="skeuo-inset p-4 md:p-5 rounded-xl border border-slate-300">
                    {/* 카드 상단 정보바 */}
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm text-slate-900">
                          {item.studentKey || item.studentName || item.title}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-200 text-slate-700">
                          ID: {item.id}
                        </span>
                      </div>

                      {/* 규격 모드 토글 (300B vs 1500B) */}
                      <div className="flex items-center gap-1 bg-slate-200 p-0.5 rounded-lg text-xs font-bold">
                        <button
                          type="button"
                          onClick={() => setByteModes(prev => ({ ...prev, [item.id]: '300B' }))}
                          className={`px-2 py-1 rounded-md transition-all ${
                            currentMode === '300B' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          300B (단기 활동)
                        </button>
                        <button
                          type="button"
                          onClick={() => setByteModes(prev => ({ ...prev, [item.id]: '1500B' }))}
                          className={`px-2 py-1 rounded-md transition-all ${
                            currentMode === '1500B' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          1500B (종합 세특)
                        </button>
                      </div>
                    </div>

                    {/* 실시간 NEIS 바이트 게이지 */}
                    <div className="mb-3 p-3 rounded-lg bg-white border border-slate-200">
                      <div className="flex items-center justify-between text-xs mb-1.5 font-bold">
                        <span className="text-slate-600">
                          NEIS 바이트 측정: {bytes} / {maxBytes} Bytes ({chars}자)
                        </span>
                        <span className={isOverLimit ? 'text-rose-600' : (isOptimal ? 'text-emerald-600' : 'text-amber-600')}>
                          {isOverLimit ? '⚠️ 바이트 초과' : (isOptimal ? '✓ 최적 권장 분량' : '권장 규격 조정 요망')}
                        </span>
                      </div>

                      <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            isOverLimit ? 'bg-rose-500' : (isOptimal ? 'bg-emerald-500' : 'bg-amber-500')
                          }`}
                          style={{ width: `${Math.min(100, bytePercent)}%` }}
                        />
                      </div>
                    </div>

                    {/* 8대 기재금지 검증 배지 및 위반 내역 */}
                    <div className="mb-3">
                      {!hasViolations ? (
                        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            <strong>NEIS 8대 기재금지 100% 무결점 통과:</strong> 공인어학시험, 교외대회, 논문, 특정 대학명, 수능 모의고사 성적, 상용 브랜드, 지위 암시, 학생이름 주어 서술 미검출
                          </span>
                        </div>
                      ) : (
                        <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs space-y-1.5">
                          <div className="flex items-center gap-1.5 font-bold text-rose-800">
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>교육부 훈령 8대 기재금지 위반 {verifyResult.violations.length}건 감지</span>
                          </div>
                          <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-800">
                            {verifyResult.violations.map((v, i) => (
                              <li key={i}>{v}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {/* 편집 가능한 세특 텍스트에어리어 */}
                    <div className="mb-3">
                      <div className="flex items-center justify-between text-xs text-slate-500 mb-1 font-medium">
                        <span>세특 본문 (교사 직접 수정 가능):</span>
                        <span>입력 시 바이트 및 금지 규정이 실시간 재계산됩니다</span>
                      </div>
                      <textarea
                        rows={5}
                        value={currentText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEditedTexts(prev => ({ ...prev, [item.id]: val }));
                        }}
                        className="w-full p-3 rounded-lg bg-white border border-slate-300 text-xs leading-relaxed text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-sans shadow-inner"
                        placeholder="학생 세특 본문을 확인하고 필요시 수정하세요..."
                      />
                    </div>

                    {/* 하단 액션 버튼 */}
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => handleReject(item)}
                        className="skeuo-btn px-3 py-2 rounded-lg text-xs font-bold text-slate-600 hover:text-rose-600"
                      >
                        반려 (재생성)
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApproveAndCopy(item)}
                        className="skeuo-btn skeuo-btn-teal px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 text-white shadow-xs"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-200" />
                            <span>✓ 클립보드 복사 및 승인 완료!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>승인 및 클립보드 복사 ▶</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* =========================================================================
          탭 4: Firebase 하이브리드 연결 관리 카드
      ========================================================================= */}
      {activeTab === 'firebase' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm md:text-base font-extrabold text-slate-900 flex items-center gap-1.5">
                <Database className="w-4 h-4 text-indigo-600" />
                <span>Firebase 하이브리드 클라우드 연결 및 오프라인 Outbox 관리</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                클라우드 연결 단절 시에도 브라우저 로컬 저장소에 평가 및 세특 데이터를 무손실 보존합니다.
              </p>
            </div>

            {/* 실시간 상태 알림 배지 */}
            <div className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-2 border ${
              isFirebaseConnected
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                : 'bg-amber-50 text-amber-800 border-amber-300'
            }`}>
              <span className={`skeuo-led ${isFirebaseConnected ? 'led-green-on animate-pulse' : 'led-amber-on'}`} />
              <span>{isFirebaseConnected ? 'Firestore 실시간 클라우드 동기화 활성화' : '로컬 오프라인 Outbox 모드 (무손실 보존)'}</span>
            </div>
          </div>

          {/* Outbox 대기열 및 수동 동기화 카드 */}
          <div className="skeuo-inset p-4 md:p-5 rounded-xl flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs font-bold text-slate-800 flex items-center gap-2 mb-1">
                <span>로컬 Outbox 동기화 대기 큐:</span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-mono">
                  {outboxCount}건 대기 중
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed max-w-xl">
                네트워크 단절 또는 Firebase 미연결 상태에서 생성된 학생 제출물 및 승인 기록이 안전하게 브라우저 로컬 스토어에 보존되어 있습니다. 온라인 복구 시 자동 전송되며 수동 즉시 동기화도 가능합니다.
              </p>
            </div>

            <button
              type="button"
              onClick={handleManualFlush}
              disabled={isFlushing || outboxCount === 0}
              className="skeuo-btn skeuo-btn-teal px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 text-white shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFlushing ? 'animate-spin' : ''}`} />
              <span>수동 즉시 동기화 (Flush)</span>
            </button>
          </div>

          {flushMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{flushMessage}</span>
            </div>
          )}

          {/* Firebase 설정 JSON 입력 폼 */}
          <div className="skeuo-inset p-4 md:p-5 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                <span>Firebase 프로젝트 구성 JSON 붙여넣기:</span>
              </label>
              <span className="text-[11px] text-slate-400">firebaseConfig 객체를 입력하세요</span>
            </div>

            <textarea
              rows={7}
              value={firebaseConfigText}
              onChange={(e) => setFirebaseConfigText(e.target.value)}
              placeholder={`{\n  "apiKey": "your-firebase-api-key",\n  "authDomain": "your-app.firebaseapp.com",\n  "projectId": "your-project-id",\n  "storageBucket": "...",\n  "messagingSenderId": "...",\n  "appId": "..."\n}`}
              className="w-full p-3 rounded-lg bg-slate-900 text-emerald-400 font-mono text-xs leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-emerald-500 shadow-inner"
            />

            {configSaveStatus && (
              <div className={`p-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
                configSaveStatus.success
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                  : 'bg-rose-50 text-rose-800 border border-rose-300'
              }`}>
                {configSaveStatus.success ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                <span>{configSaveStatus.message}</span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleSaveConfig}
                className="skeuo-btn skeuo-btn-teal px-4 py-2 rounded-lg text-xs font-bold text-white shadow-xs"
              >
                설정 저장 및 연결 ▶
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export default TeacherAgentCopilotPanel;
