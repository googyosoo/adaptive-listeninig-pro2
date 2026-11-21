import { initializeApp, getApps, getApp } from 'firebase/app';
import { 
  getFirestore, 
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection, 
  addDoc, 
  setDoc,
  getDocs, 
  doc,
  query, 
  where, 
  orderBy, 
  onSnapshot, 
  serverTimestamp 
} from 'firebase/firestore';

// ============================================================================
// 0. 스토리지 안전 가드 및 영속 키 정의 (Node ESM & 브라우저 100% 호환)
// ============================================================================
export const STORAGE_KEYS = {
  FIREBASE_CONFIG: 'adaptive_firebase_config',
  SYNC_OUTBOX: 'adaptive_sync_outbox',
  LOCAL_STORE: 'adaptive_local_store_v1'
};

const memoryStoreFallback = new Map();

function getSafeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch (_) {}
  return null;
}

function readStorageJson(key, defaultValue = null) {
  const storage = getSafeStorage();
  if (storage) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : defaultValue;
    } catch (e) {
      console.warn(`[storage] JSON 파싱 오류 (${key}):`, e);
      return defaultValue;
    }
  }
  return memoryStoreFallback.has(key) ? memoryStoreFallback.get(key) : defaultValue;
}

function writeStorageJson(key, value) {
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(value));
      return;
    } catch (e) {
      console.warn(`[storage] 저장 오류 (${key}):`, e);
    }
  }
  memoryStoreFallback.set(key, value);
}

function removeStorageKey(key) {
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.removeItem(key);
    } catch (_) {}
  }
  memoryStoreFallback.delete(key);
}

// ============================================================================
// 1. 오프라인 로컬 저장소 ('adaptive_local_store_v1') 및 인메모리 이벤트 버스
// ============================================================================
const localSubscribers = new Set();

function notifyLocalSubscribers() {
  for (const listener of localSubscribers) {
    try {
      listener();
    } catch (e) {
      console.warn("[firebase localSubscribers] error:", e);
    }
  }
}

/**
 * 오프라인 및 Firebase 미설정 상태에서도 동작하는 로컬 저장소를 반환합니다.
 */
export function getLocalStore() {
  const store = readStorageJson(STORAGE_KEYS.LOCAL_STORE, null);
  if (store && typeof store === 'object') {
    return {
      exam_submissions: store.exam_submissions || {},
      student_profiles: store.student_profiles || {},
      episodic_error_logs: store.episodic_error_logs || {},
      agent_runs: store.agent_runs || {},
      teacher_approval_queue: store.teacher_approval_queue || {},
      student_interventions: store.student_interventions || {}
    };
  }
  return {
    exam_submissions: {},
    student_profiles: {},
    episodic_error_logs: {},
    agent_runs: {},
    teacher_approval_queue: {},
    student_interventions: {}
  };
}

function saveLocalStore(store) {
  writeStorageJson(STORAGE_KEYS.LOCAL_STORE, store);
  notifyLocalSubscribers();
}

/**
 * 테스트 및 상태 초기화용 로컬 스토어 리셋 함수
 */
export function resetLocalStore() {
  const initial = {
    exam_submissions: {},
    student_profiles: {},
    episodic_error_logs: {},
    agent_runs: {},
    teacher_approval_queue: {},
    student_interventions: {}
  };
  saveLocalStore(initial);
  return initial;
}

export function getSyncOutbox() {
  return readStorageJson(STORAGE_KEYS.SYNC_OUTBOX, []);
}

function saveSyncOutbox(outbox) {
  writeStorageJson(STORAGE_KEYS.SYNC_OUTBOX, outbox);
}

// ============================================================================
// 2. Firebase 설정 및 초기화 (Firebase v13 persistentLocalCache 지원)
// ============================================================================
export const getStoredFirebaseConfig = () => {
  return readStorageJson(STORAGE_KEYS.FIREBASE_CONFIG, null);
};

export const saveFirebaseConfig = (config) => {
  if (!config) return null;
  const normalized = typeof config === 'string' ? JSON.parse(config) : config;
  writeStorageJson(STORAGE_KEYS.FIREBASE_CONFIG, normalized);
  initFirebase(normalized);
  return normalized;
};

export const clearFirebaseConfig = () => {
  removeStorageKey(STORAGE_KEYS.FIREBASE_CONFIG);
  appInstance = null;
  dbInstance = null;
  return true;
};

let appInstance = null;
let dbInstance = null;

export const initFirebase = (customConfig = null) => {
  try {
    const config = customConfig || getStoredFirebaseConfig();
    if (!config || !config.apiKey || !config.projectId) {
      return { app: null, db: null, isReady: false };
    }

    if (!getApps().length) {
      appInstance = initializeApp(config);
    } else {
      try {
        appInstance = getApp();
      } catch (_) {
        appInstance = initializeApp(config);
      }
    }

    // Firebase v13 persistentLocalCache + persistentMultipleTabManager 설정 (브라우저 환경)
    let db = null;
    const isBrowserWithIndexedDb = 
      typeof window !== 'undefined' && 
      typeof indexedDB !== 'undefined' &&
      typeof initializeFirestore === 'function' &&
      typeof persistentLocalCache === 'function';

    if (isBrowserWithIndexedDb) {
      try {
        const tabManager = typeof persistentMultipleTabManager === 'function'
          ? persistentMultipleTabManager()
          : undefined;
        db = initializeFirestore(appInstance, {
          localCache: persistentLocalCache({ tabManager })
        });
      } catch (cacheErr) {
        // 이미 initializeFirestore가 호출되었거나 캐시 구성 실패 시 getFirestore로 폴백
        try {
          db = getFirestore(appInstance);
        } catch (getErr) {
          console.warn("[Firebase] getFirestore fallback 오류:", getErr);
        }
      }
    } else {
      try {
        db = getFirestore(appInstance);
      } catch (e) {
        console.warn("[Firebase] Non-browser getFirestore 오류:", e);
      }
    }

    dbInstance = db;
    return { app: appInstance, db: dbInstance, isReady: !!dbInstance };
  } catch (err) {
    console.error("Firebase 초기화 오류:", err);
    return { app: null, db: null, isReady: false, error: err.message };
  }
};

export const getDb = () => {
  if (!dbInstance) {
    const { db } = initFirebase();
    return db;
  }
  return dbInstance;
};

export const isFirebaseReady = () => {
  return !!getDb();
};

// ============================================================================
// 3. 학생 시험 제출 (기존 saveExamToFirestore 및 하위 호환)
// ============================================================================
export const saveExamToFirestore = async (examPayload) => {
  const db = getDb();
  if (!db) {
    return { success: false, reason: 'Firebase DB 미설정' };
  }

  try {
    const cleanPayload = {
      ...examPayload,
      createdAt: serverTimestamp(),
      submittedAt: examPayload.submittedAt || new Date().toISOString()
    };
    const docRef = await addDoc(collection(db, 'exam_submissions'), cleanPayload);
    return { success: true, docId: docRef.id };
  } catch (error) {
    console.error("Firestore 시험 결과 저장 실패:", error);
    return { success: false, error: error.message };
  }
};

// ============================================================================
// 4. 이중 동기화(Dual Sync) 및 로컬 Outbox 큐
// ============================================================================
export function normalizeStudentKey(info = {}) {
  if (typeof info === 'string') return info.trim();
  const g = info.schoolGrade || info.grade || '0';
  const c = info.classNum || info.class || '0';
  const n = info.studentNum || info.num || '0';
  const name = (info.name || 'anon').trim();
  return `${g}_${c}_${n}_${name}`;
}

/**
 * 시험 제출 결과를 Firestore 'exam_submissions' 및 구글 스프레드시트에 이중 동기화합니다.
 * 미연결/오프라인 시 Outbox와 로컬 스토어에 즉시 보존하여 무손실 동기화를 보장합니다.
 */
export const syncSubmissionDual = async (payload, { googleScriptUrl = null } = {}) => {
  const submissionId = payload.clientSubmissionId || payload.id || `sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const studentKey = payload.studentKey || normalizeStudentKey(payload.studentInfo || payload);
  const nowIso = new Date().toISOString();

  const cleanPayload = {
    id: submissionId,
    clientSubmissionId: submissionId,
    studentKey,
    submittedAt: payload.submittedAt || nowIso,
    ...payload
  };

  // 1. 항상 로컬 스토어에 1차 즉시 저장 (L0/L1)
  const store = getLocalStore();
  store.exam_submissions[submissionId] = cleanPayload;
  saveLocalStore(store);

  let firestoreDocId = null;
  let needsFirestoreSync = false;
  let needsGasSync = false;
  let gasStatus = 'skipped';

  // 2. Firestore 동기화 시도
  const db = getDb();
  if (db) {
    try {
      const docRef = await addDoc(collection(db, 'exam_submissions'), {
        ...cleanPayload,
        createdAt: serverTimestamp()
      });
      firestoreDocId = docRef.id;
    } catch (err) {
      console.warn("[syncSubmissionDual] Firestore 저장 실패, Outbox에 대기:", err);
      needsFirestoreSync = true;
    }
  } else {
    needsFirestoreSync = true;
  }

  // 3. Google Apps Script POST 전송 시도
  const targetGasUrl = googleScriptUrl || payload.googleScriptUrl;
  if (targetGasUrl) {
    if (typeof fetch === 'function') {
      try {
        const gasPayload = {
          timestamp: new Date().toLocaleString('ko-KR'),
          schoolGrade: payload.studentInfo?.schoolGrade || payload.schoolGrade || '',
          classNum: payload.studentInfo?.classNum || payload.classNum || '',
          studentNum: payload.studentInfo?.studentNum || payload.studentNum || '',
          name: payload.studentInfo?.name || payload.name || '',
          email: payload.studentInfo?.email || payload.email || '',
          totalScore: payload.totalScore ?? 0,
          maxScore: payload.maxScore ?? 90,
          Q1: payload.Q1 || (payload.detailedResults?.[0]?.isMcCorrect ? 'O' : 'X') || '',
          Q2: payload.Q2 || (payload.detailedResults?.[1]?.isMcCorrect ? 'O' : 'X') || '',
          Q3: payload.Q3 || (payload.detailedResults?.[2]?.isMcCorrect ? 'O' : 'X') || '',
          aiFeedback: payload.aiFeedback || ''
        };

        await fetch(targetGasUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(gasPayload)
        });
        gasStatus = 'posted';
      } catch (gasErr) {
        console.warn("[syncSubmissionDual] 구글 시트 전송 실패, Outbox 대기:", gasErr);
        needsGasSync = true;
      }
    } else {
      needsGasSync = true;
    }
  }

  // 4. 실패한 전송 항목을 Outbox 큐에 적재
  if (needsFirestoreSync || needsGasSync) {
    const outbox = getSyncOutbox();
    outbox.push({
      id: submissionId,
      payload: cleanPayload,
      needsFirestoreSync,
      needsGasSync: !!needsGasSync,
      googleScriptUrl: targetGasUrl || null,
      queuedAt: nowIso,
      attempts: 0
    });
    saveSyncOutbox(outbox);
  }

  return {
    success: true,
    localId: submissionId,
    firestoreDocId,
    queuedInOutbox: needsFirestoreSync || needsGasSync,
    gasStatus
  };
};

/**
 * 네트워크 복구 또는 Firebase 연결 완료 시 Outbox 대기 항목을 재전송합니다.
 */
export const flushSyncOutbox = async ({ googleScriptUrl = null } = {}) => {
  const outbox = getSyncOutbox();
  if (!outbox || outbox.length === 0) {
    return { flushedCount: 0, remainingCount: 0, errors: [] };
  }

  const remaining = [];
  const errors = [];
  let flushedCount = 0;
  const db = getDb();

  for (const item of outbox) {
    let itemFinished = true;

    // Firestore 재전송
    if (item.needsFirestoreSync) {
      if (db) {
        try {
          await addDoc(collection(db, 'exam_submissions'), {
            ...item.payload,
            createdAt: serverTimestamp(),
            flushedAt: new Date().toISOString()
          });
          item.needsFirestoreSync = false;
        } catch (err) {
          itemFinished = false;
          errors.push({ id: item.id, target: 'firestore', error: err.message });
        }
      } else {
        itemFinished = false;
      }
    }

    // Google Apps Script 재전송
    if (item.needsGasSync) {
      const url = googleScriptUrl || item.googleScriptUrl;
      if (url && typeof fetch === 'function') {
        try {
          await fetch(url, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload)
          });
          item.needsGasSync = false;
        } catch (err) {
          itemFinished = false;
          errors.push({ id: item.id, target: 'gas', error: err.message });
        }
      } else {
        itemFinished = false;
      }
    }

    if (itemFinished) {
      flushedCount++;
    } else {
      item.attempts = (item.attempts || 0) + 1;
      item.lastAttemptAt = new Date().toISOString();
      remaining.push(item);
    }
  }

  saveSyncOutbox(remaining);
  return {
    flushedCount,
    remainingCount: remaining.length,
    errors
  };
};

// 브라우저 online 이벤트 시 자동 outbox 플러시 등록
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    flushSyncOutbox().catch(() => {});
  });
}

// ============================================================================
// 5. 장기 학생 프로필 ('student_profiles' - 7대 음운 EMA 및 간격 반복 큐)
// ============================================================================
export const DEFAULT_PHONETIC_MASTERY = {
  liaison_linking: 70,
  flap_t: 70,
  silent_letter: 70,
  schwa_reduction: 70,
  glottal_stop: 70,
  palatalization: 70,
  consonant_cluster_reduction: 70
};

export const getOrUpdateStudentProfile = async (studentKey, patchOrUpdater) => {
  const normKey = normalizeStudentKey(studentKey);
  const store = getLocalStore();
  const existing = store.student_profiles[normKey] || {
    studentKey: normKey,
    phoneticMastery: { ...DEFAULT_PHONETIC_MASTERY },
    phoneticAttempts: {},
    spacedRepetitionQueue: [],
    goalExamTarget: {
      targetExam: '수능 실전',
      targetGrade: '고3',
      dDay: null
    },
    level: 1,
    totalExp: 0,
    updatedAt: new Date().toISOString()
  };

  let updated;
  if (typeof patchOrUpdater === 'function') {
    updated = patchOrUpdater(existing);
  } else if (patchOrUpdater && typeof patchOrUpdater === 'object') {
    const patch = patchOrUpdater;
    let nextMastery = { ...existing.phoneticMastery };

    // EMA(지수이동평균) 업데이트 지원: patch.phoneticUpdate = { flap_t: 85 }
    if (patch.phoneticUpdate) {
      const alpha = typeof patch.emaAlpha === 'number' ? patch.emaAlpha : 0.3;
      for (const [ruleKey, observedScore] of Object.entries(patch.phoneticUpdate)) {
        if (nextMastery[ruleKey] !== undefined && typeof observedScore === 'number') {
          const prev = nextMastery[ruleKey];
          nextMastery[ruleKey] = Math.round(prev * (1 - alpha) + observedScore * alpha);
        }
      }
    } else if (patch.phoneticMastery) {
      nextMastery = { ...nextMastery, ...patch.phoneticMastery };
    }

    updated = {
      ...existing,
      ...patch,
      phoneticMastery: nextMastery,
      spacedRepetitionQueue: patch.spacedRepetitionQueue || existing.spacedRepetitionQueue,
      goalExamTarget: patch.goalExamTarget ? { ...existing.goalExamTarget, ...patch.goalExamTarget } : existing.goalExamTarget,
      updatedAt: new Date().toISOString()
    };
  } else {
    updated = existing;
  }

  // 로컬 스토어 갱신
  store.student_profiles[normKey] = updated;
  saveLocalStore(store);

  // Firestore 연결 시 원격 동기화
  const db = getDb();
  if (db) {
    try {
      await setDoc(doc(db, 'student_profiles', normKey), {
        ...updated,
        lastSyncedAt: serverTimestamp()
      }, { merge: true });
    } catch (e) {
      console.warn("[getOrUpdateStudentProfile] Firestore sync 실패 (로컬 유지):", e);
    }
  }

  return updated;
};

export const subscribeStudentProfile = (studentKey, callback) => {
  const normKey = normalizeStudentKey(studentKey);
  const db = getDb();

  if (db) {
    try {
      return onSnapshot(doc(db, 'student_profiles', normKey), (docSnap) => {
        if (docSnap.exists()) {
          callback(docSnap.data());
        } else {
          callback(getLocalStore().student_profiles[normKey] || null);
        }
      }, (err) => {
        console.warn("[subscribeStudentProfile] Firestore 오류, 로컬 폴백:", err);
        callback(getLocalStore().student_profiles[normKey] || null);
      });
    } catch (e) {
      console.warn("[subscribeStudentProfile] 구독 오류:", e);
    }
  }

  // 로컬 폴백 구독
  const deliver = () => {
    const profile = getLocalStore().student_profiles[normKey] || null;
    callback(profile);
  };
  deliver();
  localSubscribers.add(deliver);
  return () => localSubscribers.delete(deliver);
};

// ============================================================================
// 6. 일화적 오답 기억 및 간격 반복 큐 ('episodic_error_logs')
// ============================================================================
export const logEpisodicError = async (errorRecord) => {
  const id = errorRecord.id || `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanRecord = {
    id,
    studentKey: errorRecord.studentKey ? normalizeStudentKey(errorRecord.studentKey) : 'unknown',
    submissionId: errorRecord.submissionId || null,
    itemId: errorRecord.itemId || null,
    standardType: errorRecord.standardType || '',
    accent: errorRecord.accent || 'us',
    phoneticTrapType: errorRecord.phoneticTrapType || '',
    errorMode: errorRecord.errorMode || 'sa_spelling',
    userSa: errorRecord.userSa || '',
    expectedSa: errorRecord.expectedSa || errorRecord.saBlankWord || '',
    levenshteinDist: errorRecord.levenshteinDist ?? null,
    dtwScore: errorRecord.dtwScore ?? null,
    resolvedByTwinId: errorRecord.resolvedByTwinId || null,
    isResolved: !!errorRecord.resolvedByTwinId || !!errorRecord.isResolved,
    intervalStep: errorRecord.intervalStep || 1,
    nextReviewAt: errorRecord.nextReviewAt || (Date.now() + 20 * 60 * 1000), // 기본 20분 후
    loggedAt: errorRecord.loggedAt || new Date().toISOString()
  };

  const store = getLocalStore();
  store.episodic_error_logs[id] = cleanRecord;
  saveLocalStore(store);

  const db = getDb();
  if (db) {
    try {
      await setDoc(doc(db, 'episodic_error_logs', id), {
        ...cleanRecord,
        createdAt: serverTimestamp()
      }, { merge: true });
    } catch (e) {
      console.warn("[logEpisodicError] Firestore 저장 실패 (로컬 유지):", e);
    }
  }

  return cleanRecord;
};

export const getDueReviewItems = async (studentKey, nowMs = Date.now()) => {
  const normKey = normalizeStudentKey(studentKey);
  const store = getLocalStore();
  const localMatches = Object.values(store.episodic_error_logs).filter(it => 
    it.studentKey === normKey && 
    !it.isResolved && 
    !it.resolvedByTwinId && 
    Number(it.nextReviewAt) <= Number(nowMs)
  );

  const db = getDb();
  if (db) {
    try {
      const q = query(
        collection(db, 'episodic_error_logs'),
        where('studentKey', '==', normKey),
        where('isResolved', '==', false)
      );
      const snap = await getDocs(q);
      const serverItems = [];
      snap.forEach(d => {
        const data = d.data();
        if (Number(data.nextReviewAt) <= Number(nowMs) && !data.resolvedByTwinId) {
          serverItems.push({ id: d.id, ...data });
        }
      });
      if (serverItems.length > 0) {
        const map = new Map();
        localMatches.forEach(it => map.set(it.id, it));
        serverItems.forEach(it => map.set(it.id, it));
        return Array.from(map.values()).sort((a, b) => a.nextReviewAt - b.nextReviewAt);
      }
    } catch (e) {
      console.warn("[getDueReviewItems] Firestore 조회 오류, 로컬 반환:", e);
    }
  }

  return localMatches.sort((a, b) => a.nextReviewAt - b.nextReviewAt);
};

// ============================================================================
// 7. 에이전트 런 텔레메트리 ('agent_runs')
// ============================================================================
export const recordAgentRun = async (runTrace) => {
  const id = runTrace.id || `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanTrace = {
    id,
    agentType: runTrace.agentType || 'unified_agent',
    actorKey: runTrace.actorKey || 'unknown',
    status: runTrace.status || 'completed',
    engineUsed: runTrace.engineUsed || 'gemini',
    degradationLevel: runTrace.degradationLevel || 'L3',
    steps: Array.isArray(runTrace.steps) ? runTrace.steps : [],
    totalDurationMs: runTrace.totalDurationMs || 0,
    timestamp: new Date().toISOString(),
    ...runTrace
  };

  const store = getLocalStore();
  store.agent_runs[id] = cleanTrace;
  saveLocalStore(store);

  const db = getDb();
  if (db) {
    try {
      await addDoc(collection(db, 'agent_runs'), {
        ...cleanTrace,
        serverTime: serverTimestamp()
      });
    } catch (e) {
      console.warn("[recordAgentRun] Firestore 전송 오류:", e);
    }
  }

  return cleanTrace;
};

// ============================================================================
// 8. 교사 승인 대기열(HITL) 및 맞춤 처방 ('teacher_approval_queue' & 'student_interventions')
// ============================================================================
export const stageApprovalQueueItem = async (draft) => {
  const id = draft.id || `appr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanItem = {
    id,
    type: draft.type || 'diagnostic_group', // 'class_pulse' | 'diagnostic_group' | 'neis_seteuk'
    title: draft.title || '새 승인 대기 항목',
    studentKey: draft.studentKey ? normalizeStudentKey(draft.studentKey) : null,
    classKey: draft.classKey || null,
    targetStudents: Array.isArray(draft.targetStudents) 
      ? draft.targetStudents.map(normalizeStudentKey) 
      : (draft.studentKey ? [normalizeStudentKey(draft.studentKey)] : []),
    draftText: draft.draftText || draft.content || '',
    prescribedItems: Array.isArray(draft.prescribedItems) ? draft.prescribedItems : [],
    rationale: draft.rationale || '',
    status: 'pending', // 'pending' | 'approved' | 'edited_approved' | 'rejected'
    createdAt: new Date().toISOString(),
    ...draft
  };

  const store = getLocalStore();
  store.teacher_approval_queue[id] = cleanItem;
  saveLocalStore(store);

  const db = getDb();
  if (db) {
    try {
      await setDoc(doc(db, 'teacher_approval_queue', id), {
        ...cleanItem,
        serverTime: serverTimestamp()
      });
    } catch (e) {
      console.warn("[stageApprovalQueueItem] Firestore 적재 오류:", e);
    }
  }

  return cleanItem;
};

export const resolveApprovalQueueItem = async (id, { status, editedText, approvedBy = 'teacher' } = {}) => {
  const store = getLocalStore();
  const existing = store.teacher_approval_queue[id];
  if (!existing) {
    return { success: false, reason: `승인 대기 항목을 찾을 수 없습니다: ${id}` };
  }

  existing.status = status || 'approved';
  if (editedText !== undefined) {
    existing.editedText = editedText;
    existing.finalText = editedText;
  }
  existing.approvedBy = approvedBy;
  existing.resolvedAt = new Date().toISOString();

  // 요구사항: diagnostic_group 또는 개입 과제 승인 시 student_interventions에 자동 발행
  const isApproved = existing.status === 'approved' || existing.status === 'edited_approved';
  const shouldCreateIntervention = isApproved && (
    existing.type === 'diagnostic_group' ||
    existing.type === 'intervention' ||
    (existing.prescribedItems && existing.prescribedItems.length > 0)
  );

  let createdIntervention = null;
  if (shouldCreateIntervention) {
    const interventionId = `intv_${id}`;
    createdIntervention = {
      id: interventionId,
      approvalQueueId: id,
      type: existing.type,
      title: existing.title,
      content: existing.finalText || existing.editedText || existing.draftText,
      prescribedItems: existing.prescribedItems || [],
      targetStudents: existing.targetStudents || (existing.studentKey ? [existing.studentKey] : []),
      studentKey: existing.studentKey || null,
      classKey: existing.classKey || null,
      approvedAt: existing.resolvedAt,
      approvedBy: existing.approvedBy,
      completedStudents: []
    };
    store.student_interventions[interventionId] = createdIntervention;
  }

  saveLocalStore(store);

  const db = getDb();
  if (db) {
    try {
      await setDoc(doc(db, 'teacher_approval_queue', id), {
        ...existing,
        resolvedAtServer: serverTimestamp()
      }, { merge: true });

      if (createdIntervention) {
        await setDoc(doc(db, 'student_interventions', createdIntervention.id), {
          ...createdIntervention,
          serverTime: serverTimestamp()
        });
      }
    } catch (e) {
      console.warn("[resolveApprovalQueueItem] Firestore 반영 오류:", e);
    }
  }

  return { success: true, item: existing, intervention: createdIntervention };
};

export const subscribeApprovalQueue = (callback) => {
  const db = getDb();
  if (db) {
    try {
      const q = query(collection(db, 'teacher_approval_queue'), orderBy('createdAt', 'desc'));
      return onSnapshot(q, (snap) => {
        const list = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() }));
        callback(list);
      }, (err) => {
        console.warn("[subscribeApprovalQueue] Firestore 리스너 오류, 로컬 폴백:", err);
        deliverLocal();
      });
    } catch (e) {
      console.warn("[subscribeApprovalQueue] 구독 오류:", e);
    }
  }

  const deliverLocal = () => {
    const localList = Object.values(getLocalStore().teacher_approval_queue)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    callback(localList);
  };
  deliverLocal();
  localSubscribers.add(deliverLocal);
  return () => localSubscribers.delete(deliverLocal);
};

export const subscribeStudentInterventions = (studentKey, classKey, callback) => {
  const normTarget = studentKey ? normalizeStudentKey(studentKey) : null;
  const matchesStudent = (inv) => {
    if (!inv) return false;
    if (normTarget && (inv.studentKey === normTarget || (Array.isArray(inv.targetStudents) && inv.targetStudents.includes(normTarget)))) {
      return true;
    }
    if (classKey && inv.classKey === classKey) {
      return true;
    }
    return false;
  };

  const db = getDb();
  if (db) {
    try {
      const q = query(collection(db, 'student_interventions'), orderBy('approvedAt', 'desc'));
      return onSnapshot(q, (snap) => {
        const list = [];
        snap.forEach(d => {
          const data = { id: d.id, ...d.data() };
          if (matchesStudent(data)) list.push(data);
        });
        callback(list);
      }, (err) => {
        console.warn("[subscribeStudentInterventions] Firestore 오류, 로컬 폴백:", err);
        deliverLocal();
      });
    } catch (e) {
      console.warn("[subscribeStudentInterventions] 구독 오류:", e);
    }
  }

  const deliverLocal = () => {
    const localList = Object.values(getLocalStore().student_interventions)
      .filter(matchesStudent)
      .sort((a, b) => (b.approvedAt || '').localeCompare(a.approvedAt || ''));
    callback(localList);
  };
  deliverLocal();
  localSubscribers.add(deliverLocal);
  return () => localSubscribers.delete(deliverLocal);
};

// ============================================================================
// 9. 교사용 전체 실시간 리스너 및 학생 개인 구독 (기존 함수 고도화)
// ============================================================================
export const subscribeAllSubmissionsRealtime = (callback) => {
  const db = getDb();
  if (db) {
    try {
      const q = query(
        collection(db, 'exam_submissions'),
        orderBy('createdAt', 'desc')
      );

      return onSnapshot(q, (snapshot) => {
        const submissions = [];
        snapshot.forEach(docSnap => {
          submissions.push({
            id: docSnap.id,
            ...docSnap.data()
          });
        });
        callback(submissions);
      }, (error) => {
        console.warn("Firestore 실시간 리스너 오류, 로컬 폴백:", error);
        deliverLocal();
      });
    } catch (e) {
      console.warn("Firestore 구독 실패:", e);
    }
  }

  const deliverLocal = () => {
    const list = Object.values(getLocalStore().exam_submissions)
      .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
    callback(list);
  };
  deliverLocal();
  localSubscribers.add(deliverLocal);
  return () => localSubscribers.delete(deliverLocal);
};

export const subscribeStudentSubmissions = (schoolGrade, classNum, studentNum, name, callback) => {
  const matchesStudent = (data) => {
    if (!data) return false;
    const matchGrade = !schoolGrade || String(data.schoolGrade || data.studentInfo?.schoolGrade) === String(schoolGrade);
    const matchClass = !classNum || String(data.classNum || data.studentInfo?.classNum) === String(classNum);
    const matchNum = !studentNum || String(data.studentNum || data.studentInfo?.studentNum) === String(studentNum);
    const matchName = !name || String(data.name || data.studentInfo?.name) === String(name);
    return matchGrade && matchClass && matchNum && matchName;
  };

  const db = getDb();
  if (db) {
    try {
      const q = query(
        collection(db, 'exam_submissions'),
        where('schoolGrade', '==', String(schoolGrade)),
        where('classNum', '==', String(classNum)),
        where('studentNum', '==', String(studentNum)),
        where('name', '==', String(name))
      );

      return onSnapshot(q, (snapshot) => {
        const records = [];
        snapshot.forEach(docSnap => {
          records.push({ id: docSnap.id, ...docSnap.data() });
        });
        callback(records);
      }, (err) => {
        console.warn("학생 Firestore 구독 오류, 로컬 폴백:", err);
        deliverLocal();
      });
    } catch (e) {
      console.warn("학생 Firestore 쿼리 실패:", e);
    }
  }

  const deliverLocal = () => {
    const list = Object.values(getLocalStore().exam_submissions).filter(matchesStudent);
    callback(list);
  };
  deliverLocal();
  localSubscribers.add(deliverLocal);
  return () => localSubscribers.delete(deliverLocal);
};
