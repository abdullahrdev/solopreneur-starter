'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { UserSession } from '@starter/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getApiUrl } from '@/lib/features';

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

function deviceLabel(userAgent: string | null) {
  const value = userAgent?.trim();
  if (!value) return 'Unknown device';
  return value.length > 72 ? `${value.slice(0, 72)}…` : value;
}

export function SettingsSessions() {
  const router = useRouter();
  const apiUrl = getApiUrl();
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [sessions, setSessions] = useState<UserSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const accessToken = await getAccessToken();
    setToken(accessToken);
    if (!accessToken) {
      setSessions(null);
      setReady(true);
      return;
    }
    const res = await fetch(`${apiUrl}/auth/sessions`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      setSessions([]);
      setError('Could not load sessions');
      setReady(true);
      return;
    }
    const data = (await res.json()) as { sessions?: UserSession[] };
    setSessions(data.sessions ?? []);
    setReady(true);
  }, [apiUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(session: UserSession) {
    if (!token) return;
    const prompt = session.current
      ? 'Sign out this device? You will need to sign in again here.'
      : 'Sign out this session? That device will need to sign in again.';
    if (!window.confirm(prompt)) return;

    setPendingId(session.id);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/sessions/${session.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(data.message ?? 'Could not revoke session');
      }
      if (session.current) {
        await fetch('/api/session', { method: 'DELETE' });
        router.push('/signin');
        router.refresh();
        return;
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not revoke session');
    } finally {
      setPendingId(null);
    }
  }

  if (!ready) {
    return <p className="text-sm text-muted-foreground">Loading sessions…</p>;
  }

  if (!token) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to view and revoke sessions.
      </p>
    );
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-medium">Sessions</h2>
        <p className="text-sm text-muted-foreground">
          Devices that are signed in. Revoke one if you do not recognize it.
        </p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {sessions && sessions.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">No active sessions.</p>
      ) : null}
      {sessions && sessions.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Device</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sessions.map((session) => (
              <TableRow key={session.id}>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <span title={session.userAgent ?? undefined}>
                      {deviceLabel(session.userAgent)}
                    </span>
                    {session.current ? <Badge>Current</Badge> : null}
                  </div>
                </TableCell>
                <TableCell>{formatWhen(session.createdAt)}</TableCell>
                <TableCell>{formatWhen(session.lastUsedAt)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pendingId === session.id}
                    onClick={() => void revoke(session)}
                  >
                    Revoke
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </section>
  );
}
