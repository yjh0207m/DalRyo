import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {commandRun, readActiveRun} from '../services/runJournal.service';
import {pendingRuns, uploadPendingRun, type PendingRun} from '../services/runOutbox.service';
import type {RunSessionSnapshot} from '../types/runSession';

export function useRunRecovery(uid?: string) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [active, setActive] = useState<RunSessionSnapshot | null>(null);
  const [queue, setQueue] = useState<PendingRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const epoch = useRef(0), syncOwner = useRef<number | null>(null);
  const refreshRequest = useRef(0);
  const owner = useRef(uid); owner.current = uid;
  const refresh = useCallback(async () => {
    if (!uid || owner.current !== uid) return;
    const revision = epoch.current;
    const request = ++refreshRequest.current;
    const isCurrent = () => revision === epoch.current && request === refreshRequest.current;
    try {
      const [session, entries] = await Promise.all([readActiveRun(uid), pendingRuns(uid)]);
      if (!isCurrent()) return;
      const copied = session?.phase === 'finished' && entries.some(run => run.id === `${uid}_${session.startedAtMs}`);
      if (copied) await commandRun(session!, 'clear').catch(() => undefined);
      if (isCurrent()) {
        setActive(copied ? null : session);
        setQueue(old => entries.length === old.length && entries.every((entry, index) => entry.id === old[index].id) ? old : entries);
        setStatus('ready');
      }
    } catch {if (isCurrent()) setStatus('error');}
  }, [uid]);
  const sync = useCallback(async () => {
    const revision = epoch.current;
    if (!uid || owner.current !== uid || syncOwner.current === revision) return;
    syncOwner.current = revision;
    setSyncing(true);
    try {
      for (const entry of await pendingRuns(uid)) {
        if (revision !== epoch.current) break;
        try {await uploadPendingRun(uid, entry.id);}
        catch { /* Keep this entry; later runs may still be accepted. */ }
      }
    } catch { /* Refresh reports a local read failure. */ }
    finally {
      if (syncOwner.current === revision) syncOwner.current = null;
      if (revision === epoch.current) {setSyncing(false); refresh();}
    }
  }, [uid, refresh]);
  useEffect(() => {
    const generation = ++epoch.current; setStatus('loading'); setActive(null); setQueue([]); setSyncing(false);
    refresh().then(() => {if (generation === epoch.current) sync();});
    const interval = setInterval(() => {if (AppState.currentState === 'active') sync();}, 15000);
    const subscription = AppState.addEventListener('change', state => {if (state === 'active') sync();});
    return () => {
      epoch.current = generation + 1; clearInterval(interval); subscription.remove();
      // An account change must not keep recording the previous account's GPS.
      if (uid) readActiveRun(uid).then(session => session?.phase === 'running' ? commandRun(session, 'pause') : undefined).catch(() => {});
    };
  }, [uid, refresh, sync]);
  const entries = useMemo(() => queue.filter(entry => entry.context?.uid === uid), [queue, uid]);
  return {status, active, pending: entries.length, entries, syncing, refresh, sync, dismiss: () => setActive(null)};
}
