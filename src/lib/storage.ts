import type { AppSettings, BackupPayload, Scenario, SessionRecord } from '../types';

const SETTINGS_KEY = 'speakflow_settings_v1';
const DB_NAME = 'speakflow_ai_db';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_SCENARIOS = 'custom_scenarios';

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  availableChatModels: [],
  availableTtsModels: [],
  chatModel: 'gemini-3.1-flash-lite',
  liteModel: 'gemini-flash-lite-latest',
  useSameModelForReport: true,
  reportModel: 'gemini-3.1-flash-lite',
  reduceThinking: true,
  ttsMode: 'browser',
  browserAccent: 'en-US',
  browserVoiceURI: '',
  speechRate: 1.0,
  geminiTtsModel: 'gemini-3.1-flash-tts-preview',
  geminiVoiceName: 'Zephyr',
  handsFreeSilenceMs: 1500,
  micThreshold: 0.03,
  theme:
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  dismissedIosNotice: false,
  speedOptV2: true,
};

export function loadSettings(): AppSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      // Ensure boolean default stays true if missing from older saved object
      useSameModelForReport:
        typeof parsed.useSameModelForReport === 'boolean'
          ? parsed.useSameModelForReport
          : true,
    };
    // One-time speed migration for existing users who still had old slow defaults
    if (!parsed.speedOptV2) {
      merged.reduceThinking = true;
      if (parsed.handsFreeSilenceMs === 2200) {
        merged.handsFreeSilenceMs = 1500;
      }
      merged.speedOptV2 = true;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'session_id' });
      }
      if (!db.objectStoreNames.contains(STORE_SCENARIOS)) {
        db.createObjectStore(STORE_SCENARIOS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Không thể mở cơ sở dữ liệu cục bộ.'));
  });
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Lỗi truy vấn IndexedDB.'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      })
  );
}

export async function getAllSessions(): Promise<SessionRecord[]> {
  try {
    const list = await txPromise<SessionRecord[]>(STORE_SESSIONS, 'readonly', (s) => s.getAll());
    return list.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveSessionRecord(record: SessionRecord): Promise<void> {
  // Strip any transient audioUrl before persisting to IndexedDB
  const sanitized: SessionRecord = {
    ...record,
    turns: record.turns.map(({ ...t }) => {
      const copy = { ...t } as Record<string, unknown>;
      delete copy.audioUrl;
      return copy as SessionRecord['turns'][number];
    }),
  };
  await txPromise(STORE_SESSIONS, 'readwrite', (s) => s.put(sanitized));
}

export async function deleteSessionRecord(sessionId: string): Promise<void> {
  await txPromise(STORE_SESSIONS, 'readwrite', (s) => s.delete(sessionId));
}

export async function getAllCustomScenarios(): Promise<Scenario[]> {
  try {
    const list = await txPromise<Scenario[]>(STORE_SCENARIOS, 'readonly', (s) => s.getAll());
    return list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  } catch {
    return [];
  }
}

export async function saveCustomScenario(scenario: Scenario): Promise<void> {
  await txPromise(STORE_SCENARIOS, 'readwrite', (s) =>
    s.put({ ...scenario, category: 'custom', isCustom: true })
  );
}

export async function deleteCustomScenario(id: string): Promise<void> {
  await txPromise(STORE_SCENARIOS, 'readwrite', (s) => s.delete(id));
}

/**
 * Exports sessions and custom scenarios as JSON payload. NEVER exports API Key.
 */
export async function buildBackupPayload(): Promise<BackupPayload> {
  const [sessions, customScenarios] = await Promise.all([
    getAllSessions(),
    getAllCustomScenarios(),
  ]);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sessions,
    customScenarios,
  };
}

export function validateBackupJson(rawText: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('File không đúng định dạng JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Cấu trúc file sao lưu không hợp lệ.');
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.sessions) || !Array.isArray(obj.customScenarios)) {
    throw new Error('File sao lưu thiếu danh sách `sessions` hoặc `customScenarios`.');
  }

  const validSessions = obj.sessions.filter(
    (s): s is SessionRecord =>
      Boolean(s) &&
      typeof s === 'object' &&
      typeof (s as SessionRecord).session_id === 'string' &&
      typeof (s as SessionRecord).createdAt === 'number' &&
      Boolean((s as SessionRecord).report)
  );

  const validScenarios = obj.customScenarios.filter(
    (c): c is Scenario =>
      Boolean(c) &&
      typeof c === 'object' &&
      typeof (c as Scenario).id === 'string' &&
      typeof (c as Scenario).title === 'string' &&
      typeof (c as Scenario).aiRole === 'string'
  );

  return {
    version: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    sessions: validSessions,
    customScenarios: validScenarios,
  };
}

export function mergeBackupData(
  existingSessions: SessionRecord[],
  existingScenarios: Scenario[],
  incoming: BackupPayload
): {
  newSessions: SessionRecord[];
  newScenarios: Scenario[];
  addedSessions: number;
  addedScenarios: number;
} {
  const sessionIds = new Set(existingSessions.map((s) => s.session_id));
  const scenarioIds = new Set(existingScenarios.map((c) => c.id));

  const newSessions = incoming.sessions.filter((s) => !sessionIds.has(s.session_id));
  const newScenarios = incoming.customScenarios.filter((c) => !scenarioIds.has(c.id));

  return {
    newSessions,
    newScenarios,
    addedSessions: newSessions.length,
    addedScenarios: newScenarios.length,
  };
}

export async function importBackupPayload(
  payload: BackupPayload
): Promise<{ addedSessions: number; addedScenarios: number }> {
  const [existingSessions, existingScenarios] = await Promise.all([
    getAllSessions(),
    getAllCustomScenarios(),
  ]);

  const { newSessions, newScenarios, addedSessions, addedScenarios } = mergeBackupData(
    existingSessions,
    existingScenarios,
    payload
  );

  for (const s of newSessions) {
    await saveSessionRecord(s);
  }
  for (const c of newScenarios) {
    await saveCustomScenario(c);
  }

  return { addedSessions, addedScenarios };
}
