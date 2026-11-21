// Web Audio API 기반 수능 오리지널 시그널 차임벨 (딩동댕~) 합성기
export function playChimeAudio() {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined') {
        resolve();
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        resolve();
        return;
      }
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      // 수능 차임벨 4음 주파수: Sol(G4: 392Hz) -> Si(B4: 493.88Hz) -> Re(D5: 587.33Hz) -> Sol(G5: 783.99Hz)
      const notes = [392.00, 493.88, 587.33, 783.99];
      const noteDuration = 0.22;
      const now = ctx.currentTime;

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * noteDuration);

        // 감쇠 엔벨로프 (맑은 종소리 잔향)
        gain.gain.setValueAtTime(0, now + idx * noteDuration);
        gain.gain.linearRampToValueAtTime(0.25, now + idx * noteDuration + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * noteDuration + noteDuration + 0.35);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + idx * noteDuration);
        osc.stop(now + idx * noteDuration + noteDuration + 0.4);
      });

      setTimeout(() => {
        try {
          ctx.close();
        } catch (e) {}
        resolve();
      }, (notes.length * noteDuration + 0.4) * 1000);
    } catch (e) {
      console.error("Chime Error:", e);
      resolve();
    }
  });
}

// Node 및 브라우저 호환 atob 헬퍼
const safeAtob = (str) => {
  if (typeof atob === 'function') {
    return atob(str);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'base64').toString('binary');
  }
  throw new Error("atob is not supported in this environment");
};

// Gemini 오디오 PCM 24000Hz -> 브라우저 표준 WAV Blob 변환기
export const pcmToWavBlobUrl = (base64Pcm, sampleRate = 24000) => {
  try {
    const binaryString = safeAtob(base64Pcm);
    const len = binaryString.length;
    const pcmData = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      pcmData[i] = binaryString.charCodeAt(i);
    }

    const wavHeader = new ArrayBuffer(44);
    const view = new DataView(wavHeader);

    // RIFF identifier
    view.setUint32(0, 0x52494646, false); // "RIFF"
    view.setUint32(4, 36 + pcmData.length, true); // Chunk size
    view.setUint32(8, 0x57415645, false); // "WAVE"

    // fmt sub-chunk
    view.setUint32(12, 0x666d7420, false); // "fmt "
    view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
    view.setUint16(20, 1, true); // AudioFormat (1 for PCM)
    view.setUint16(22, 1, true); // NumChannels (1: Mono)
    view.setUint32(24, sampleRate, true); // SampleRate
    view.setUint32(28, sampleRate * 2, true); // ByteRate
    view.setUint16(32, 2, true); // BlockAlign
    view.setUint16(34, 16, true); // BitsPerSample

    // data sub-chunk
    view.setUint32(36, 0x64617461, false); // "data"
    view.setUint32(40, pcmData.length, true); // Subchunk2Size

    let wavBlob = null;
    if (typeof Blob !== 'undefined') {
      wavBlob = new Blob([wavHeader, pcmData], { type: 'audio/wav' });
    }

    let url = null;
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && wavBlob) {
      url = URL.createObjectURL(wavBlob);
    } else {
      url = `blob:mock-audio://pcm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }

    registerAudioUrl(url);
    return url;
  } catch (e) {
    console.error("PCM to WAV Conversion Error:", e);
    return null;
  }
};

// ============================================================================
// 1. Object URL 생명주기 추적 및 메모리 누수 방지
// ============================================================================
const activeAudioUrls = new Set();

/**
 * 생성된 오디오 Blob URL을 등록하여 메모리 누수를 방지합니다.
 * @param {string} url
 * @returns {string} 등록된 url
 */
export function registerAudioUrl(url) {
  if (url && typeof url === 'string') {
    activeAudioUrls.add(url);
  }
  return url;
}

/**
 * 단일 오디오 Object URL을 안전하게 해제합니다.
 * @param {string} url
 * @returns {boolean} 해제 성공 여부
 */
export function revokeAudioUrl(url) {
  if (!url || typeof url !== 'string') return false;
  activeAudioUrls.delete(url);

  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
      return true;
    } catch (e) {
      console.warn("revokeAudioUrl failure:", e);
    }
  }
  return true;
}

/**
 * 등록된 모든 오디오 Object URL을 일괄 해제합니다.
 * @returns {number} 해제된 URL 개수
 */
export function revokeAllAudioUrls() {
  const count = activeAudioUrls.size;
  for (const url of activeAudioUrls) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
  }
  activeAudioUrls.clear();
  return count;
}

// ============================================================================
// 2. 50MB LRU 인메모리 오디오 Blob 캐시 (Lookahead Pre-fetching 비용 절감)
// ============================================================================
export const MAX_AUDIO_CACHE_BYTES = 50 * 1024 * 1024; // 50MB

class AudioLruCache {
  constructor(maxBytes = MAX_AUDIO_CACHE_BYTES) {
    this.maxBytes = maxBytes;
    this.currentBytes = 0;
    this.cache = new Map(); // key -> { blob, size, objectUrl, lastAccessed }
  }

  get(key) {
    if (!this.cache.has(key)) return null;
    const entry = this.cache.get(key);
    // LRU 순서 갱신: 삭제 후 재삽입
    this.cache.delete(key);
    entry.lastAccessed = Date.now();
    this.cache.set(key, entry);
    return entry.objectUrl;
  }

  set(key, blob) {
    if (!key || !blob) return null;
    const size = typeof blob.size === 'number' ? blob.size : (blob.byteLength || 1024);

    // 기존 항목 교체 시 용량 및 기존 URL 정리
    if (this.cache.has(key)) {
      const existing = this.cache.get(key);
      this.currentBytes -= existing.size;
      revokeAudioUrl(existing.objectUrl);
      this.cache.delete(key);
    }

    // 새 항목 추가 전 50MB 한도 초과 시 LRU 퇴거
    while (this.currentBytes + size > this.maxBytes && this.cache.size > 0) {
      const oldestKey = this.cache.keys().next().value;
      const oldestEntry = this.cache.get(oldestKey);
      this.currentBytes -= oldestEntry.size;
      revokeAudioUrl(oldestEntry.objectUrl);
      this.cache.delete(oldestKey);
    }

    let objectUrl = null;
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        objectUrl = URL.createObjectURL(blob);
      } catch (_) {}
    }
    if (!objectUrl) {
      objectUrl = `blob:mock-audio://cached-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }

    registerAudioUrl(objectUrl);

    this.cache.set(key, {
      blob,
      size,
      objectUrl,
      lastAccessed: Date.now()
    });
    this.currentBytes += size;

    return objectUrl;
  }

  clear() {
    for (const [, entry] of this.cache) {
      revokeAudioUrl(entry.objectUrl);
    }
    this.cache.clear();
    this.currentBytes = 0;
  }

  getStats() {
    return {
      count: this.cache.size,
      currentBytes: this.currentBytes,
      maxBytes: this.maxBytes,
      keys: Array.from(this.cache.keys())
    };
  }
}

const globalAudioCache = new AudioLruCache();

/**
 * 캐시된 오디오 Blob URL을 조회합니다 (LRU 갱신).
 * @param {string} cacheKey
 * @returns {string|null}
 */
export function getCachedAudioUrl(cacheKey) {
  return globalAudioCache.get(cacheKey);
}

/**
 * 오디오 Blob을 50MB LRU 캐시에 저장하고 Object URL을 반환합니다.
 * @param {string} cacheKey
 * @param {Blob|Uint8Array|ArrayBuffer} blob
 * @returns {string|null}
 */
export function cacheAudioBlob(cacheKey, blob) {
  let targetBlob = blob;
  if (typeof Blob !== 'undefined' && (blob instanceof Uint8Array || blob instanceof ArrayBuffer)) {
    targetBlob = new Blob([blob], { type: 'audio/wav' });
  }
  return globalAudioCache.set(cacheKey, targetBlob);
}

/**
 * 오디오 캐시 통계(용량, 항목 수 등)를 반환합니다.
 */
export function getAudioCacheStats() {
  return globalAudioCache.getStats();
}

/**
 * 오디오 캐시 전체를 비우고 URL을 해제합니다.
 */
export function clearAudioCache() {
  globalAudioCache.clear();
}

// ============================================================================
// 3. 동시성 제어 오디오 프리페치 큐 러너 (최대 동시성 2 제한)
// ============================================================================
/**
 * 대화 대본 등의 오디오를 최대 동시성(기본 2)으로 제한하며 순차 프리페치합니다.
 * @param {Array<any>} items 프리페치할 작업 항목 배열
 * @param {Function} workerFn (item, index) => Promise<any>
 * @param {number} maxConcurrency 최대 동시 실행 개수 (기본 2)
 * @returns {Promise<Array<any>>} 원본 항목 순서와 일치하는 결과 배열
 */
export async function prefetchAudioWithConcurrency(items, workerFn, maxConcurrency = 2) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }
  const concurrencyLimit = Math.max(1, Number(maxConcurrency) || 2);
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      try {
        results[currentIndex] = await workerFn(items[currentIndex], currentIndex);
      } catch (err) {
        console.warn(`[audioPrefetch] Error at item index ${currentIndex}:`, err);
        results[currentIndex] = null;
      }
    }
  }

  const workerCount = Math.min(items.length, concurrencyLimit);
  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);

  return results;
}
