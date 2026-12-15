import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { FleetNote, FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { useBranchStore } from '@/app/branch-store';
import { useCan } from '@/app/permissions';

function liveTone(count: number) {
  return count > 0 ? 'danger' : 'ok';
}

const PROTOCOL_WORDS: Record<string, string> = {
  webhook: 'Company link',
  oem_tls: 'Manufacturer link',
  mqtt: 'MQTT tracker',
  obd: 'OBD plug',
};

const ALERT_WORDS: Record<string, string> = {
  overspeed: 'Speeding',
  idle: 'Long idling',
  geofence: 'Left or entered an area',
  fuel_drop: 'Sudden fuel drop',
  harsh_braking: 'Harsh braking',
  no_signal: 'Tracker offline',
};

const alertLabel = (value?: string) => ALERT_WORDS[String(value || '').toLowerCase()] ?? 'Safety alert';

export function TelematicsPage() {
  const toast = useToast();
  const can = useCan();
  const { activeBranchId } = useBranchStore();
  const { data: paged } = useAllVehicles(activeBranchId);
  const vehicles = useMemo(() => paged?.data ?? [], [paged]);
  const [live, setLive] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [commands, setCommands] = useState<any[]>([]);
  const [geofences, setGeofences] = useState<any[]>([]);
  const [scores, setScores] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  const [rules, setRules] = useState<any>({ overspeedKph: 80, idleMinutes: 10, fuelDropPct: 15, geofenceAlerts: true });
  const [busy, setBusy] = useState(false);
  const [deviceForm, setDeviceForm] = useState({ vehicleId: '', deviceId: '', provider: '', protocol: 'webhook', secret: '' });
  const [fenceForm, setFenceForm] = useState({ name: '', centerLat: '', centerLng: '', radiusM: '500' });
  const [replayVehicleId, setReplayVehicleId] = useState('');
  const [replayFrom, setReplayFrom] = useState(new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 16));
  const [replayTo, setReplayTo] = useState(new Date().toISOString().slice(0, 16));
  const [replay, setReplay] = useState<any>(null);

  const load = async () => {
    setBusy(true);
    try {
      const [l, a, d, g, s, st, r, c] = await Promise.all([
        api<any>('/telematics/live').catch(() => null),
        api<any[]>('/telematics/alerts?status=open').catch(() => []),
        api<any[]>('/telematics/devices').catch(() => []),
        api<any[]>('/geofences').catch(() => []),
        api<any>('/telematics/scores?days=30').catch(() => null),
        api<any>('/telematics/status').catch(() => null),
        api<any>('/telematics/rules').catch(() => null),
        api<any[]>('/telematics/commands').catch(() => []),
      ]);
      setLive(l); setAlerts(a ?? []); setDevices(d ?? []); setGeofences(g ?? []); setScores(s); setStatus(st);
      setCommands(c ?? []);
      if (r) setRules(r);
    } finally { setBusy(false); }
  };

  useEffect(() => { void load(); }, []);

  const acknowledge = async (alert: any, statusValue: 'acknowledged' | 'resolved') => {
    setBusy(true);
    try {
      await api(`/telematics/alerts/${alert._id}`, { method: 'PATCH', body: { status: statusValue } });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not update alert', 'danger');
    } finally { setBusy(false); }
  };

  const createDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deviceForm.vehicleId || !deviceForm.deviceId) return;
    setBusy(true);
    try {
      const result = await api<any>('/telematics/devices', { method: 'POST', body: deviceForm });
      toast(`Device created. Secret: ${result.secret || 'already set'}`, 'ok');
      setDeviceForm({ vehicleId: '', deviceId: '', provider: '', protocol: 'webhook', secret: '' });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not create device', 'danger');
    } finally { setBusy(false); }
  };

  const createGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fenceForm.name || !fenceForm.centerLat || !fenceForm.centerLng) return;
    setBusy(true);
    try {
      await api('/geofences', { method: 'POST', body: { ...fenceForm, centerLat: Number(fenceForm.centerLat), centerLng: Number(fenceForm.centerLng), radiusM: Number(fenceForm.radiusM) } });
      toast('Geofence created', 'ok');
      setFenceForm({ name: '', centerLat: '', centerLng: '', radiusM: '500' });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not create geofence', 'danger');
    } finally { setBusy(false); }
  };

  const saveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const updated = await api<any>('/telematics/rules', {
        method: 'PATCH',
        body: {
          overspeedKph: Number(rules.overspeedKph),
          idleMinutes: Number(rules.idleMinutes),
          fuelDropPct: Number(rules.fuelDropPct),
          geofenceAlerts: rules.geofenceAlerts !== false,
        },
      });
      setRules(updated);
      toast('Alert rules saved', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not save alert rules', 'danger');
    } finally { setBusy(false); }
  };

  const runReplay = async () => {
    if (!replayVehicleId) return;
    setBusy(true);
    try {
      setReplay(await api<any>(`/vehicles/${encodeURIComponent(replayVehicleId)}/telematics/replay?from=${encodeURIComponent(new Date(replayFrom).toISOString())}&to=${encodeURIComponent(new Date(replayTo).toISOString())}`));
    } catch (err: any) {
      toast(err?.message || 'Could not load replay', 'danger');
    } finally { setBusy(false); }
  };

  const immobilize = async (vehicleId: string, command: 'immobilize' | 'restore') => {
    const expected = command === 'immobilize' ? 'IMMOBILIZE' : 'RESTORE';
    const reason = window.prompt(
      command === 'immobilize'
        ? 'Reason for stopping this engine remotely (minimum 5 characters):'
        : 'Reason for allowing this engine to start again (minimum 5 characters):',
    );
    if (reason === null) return;
    if (reason.trim().length < 5) {
      toast('Enter a reason of at least 5 characters.', 'danger');
      return;
    }
    const confirmation = window.prompt(
      command === 'immobilize'
        ? 'This stops the engine once the tracker confirms. Only when the vehicle is parked. Type IMMOBILIZE to continue:'
        : 'This allows the engine to start again once the tracker confirms. Type RESTORE to continue:',
    );
    if (String(confirmation || '').trim().toUpperCase() !== expected) {
      toast(`Confirmation did not match ${expected}. Nothing was sent.`, 'danger');
      return;
    }
    setBusy(true);
    try {
      const result = await api<any>(`/vehicles/${vehicleId}/immobilizer`, {
        method: 'POST',
        body: { command, reason: reason.trim(), confirm: expected },
      });
      toast(
        result?.message ||
          (result?.delivered
            ? 'Command sent. The tracker must confirm before the engine state changes.'
            : 'The tracker adapter did not accept the command.'),
        result?.delivered ? 'ok' : 'danger',
      );
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not send the request to the tracker.', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Trackers and live operations"
        description="See where your vehicles are, get safety alerts, and check how each vehicle has been driven."
        help={{
          title: 'Trackers and live operations — what this page does',
          intro:
            'If your vehicles have a tracking device fitted, this page shows their latest position, speed and fuel level, plus any safety warnings.',
          sections: [
            {
              heading: 'Live positions',
              body: 'The last signal from each vehicle. “Open map” shows the location. A vehicle with no signal will not appear here.',
            },
            {
              heading: 'Alerts',
              body: 'Warnings such as speeding, long idling, or leaving an area you marked. Acknowledge when you have seen one, or resolve it when it is handled.',
            },
            {
              heading: 'Areas (geofences)',
              body: 'Draw a circle around a depot, customer site or city. You get an alert when a vehicle enters or leaves it.',
            },
            {
              heading: 'Driving score',
              body: 'A 0–100 score for each vehicle for the last 30 days. Higher is better. It uses speeding, idling and area alerts.',
            },
            {
              heading: 'Stopping a vehicle remotely',
              body: 'Only use this in an emergency. The command waits until the tracker confirms it — never while the vehicle is moving.',
            },
          ],
        }}
        actions={<Button variant="secondary" loading={busy} onClick={() => void load()}>Refresh</Button>}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Trackers online', status?.activeDevices ?? devices.filter((d) => d.status === 'active').length],
          ['Open alerts', status?.openAlerts ?? alerts.length],
          ['Location points saved', status?.totalPositions ?? 0],
          ['Waiting for device', status?.queuedCommands ?? 0],
          ['History kept (days)', status?.retentionDays ?? 180],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-2xl font-bold text-ink">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <CardTitle>Where vehicles are now ({live?.positions?.length ?? 0})</CardTitle>
        <FleetNote>Positions come from the tracker. A vehicle is not shown if its tracker has not reported recently.</FleetNote>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(live?.positions || []).map((row: any) => (
            <div key={row.vehicleId} className="rounded-xl border border-line p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-ink">{row.registrationNumber || 'Vehicle'}</div>
                  <div className="text-xs text-ink-mute">{row.name || 'No name'} · {row.status || 'Status not shared'}</div>
                </div>
                <Badge tone={liveTone(Number(row.openAlerts || 0))}>{row.openAlerts || 0} alerts</Badge>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-ink-soft">
                <span>Speed: {row.speedKph ?? 0} km/h</span>
                <span>Engine: {row.ignition ? 'On' : 'Off'}</span>
                <span>Fuel: {row.fuelLevelPct != null ? `${row.fuelLevelPct}%` : 'Not reported'}</span>
                <span>{row.at ? new Date(row.at).toLocaleTimeString() : 'Time not reported'}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                {row.lat != null && row.lng != null && (
                  <a href={`https://maps.google.com/?q=${row.lat},${row.lng}`} target="_blank" rel="noreferrer" className="font-bold text-brand-700">
                    Open map →
                  </a>
                )}
                {can('vehicles.manage') && (
                  <>
                    <button type="button" className="font-bold text-danger" onClick={() => void immobilize(row.vehicleId, 'immobilize')}>
                      Stop engine remotely
                    </button>
                    <button type="button" className="font-bold text-ok" onClick={() => void immobilize(row.vehicleId, 'restore')}>
                      Allow engine again
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
          {(live?.positions || []).length === 0 && (
            <div className="text-sm text-ink-mute">No vehicle has reported a position yet. Check that trackers are fitted and switched on.</div>
          )}
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Alerts to review ({alerts.length})</CardTitle>
          <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
            {alerts.map((alert) => (
              <div key={alert._id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-ink">{alertLabel(alert.type)}</span>
                  <Badge tone={alert.severity === 'critical' ? 'danger' : alert.severity === 'warning' ? 'warn' : 'neutral'}>
                    {alert.severity === 'critical' ? 'Urgent' : alert.severity === 'warning' ? 'Needs a look' : 'Information'}
                  </Badge>
                </div>
                <div className="mt-1 text-ink-soft">{alert.message}</div>
                <div className="mt-1 text-xs text-ink-mute">{alert.at ? new Date(alert.at).toLocaleString() : '—'}</div>
                <div className="mt-2 flex gap-3 text-xs">
                  <button type="button" className="font-bold text-brand-700" onClick={() => void acknowledge(alert, 'acknowledged')}>
                    I have seen this
                  </button>
                  <button type="button" className="font-bold text-ok" onClick={() => void acknowledge(alert, 'resolved')}>
                    Mark as handled
                  </button>
                </div>
              </div>
            ))}
            {alerts.length === 0 && <div className="text-sm text-ink-mute">No alerts. Your fleet is driving safely.</div>}
          </div>
        </Card>

        <Card>
          <CardTitle>Driving score (last 30 days)</CardTitle>
          <p className="mt-1 text-xs text-ink-mute">100 is a perfect score. Lower scores mean more speeding, idling or area alerts.</p>
          <div className="mt-3 space-y-2 text-sm">
            {(scores?.vehicles || []).slice(0, 8).map((row: any) => (
              <div key={row.vehicleId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                <span className="font-semibold text-ink">{row.registrationNumber || 'Vehicle'}</span>
                <span className="text-xs text-ink-soft">
                  Speeding {row.alerts.overspeed} · Idling {row.alerts.idle} · Area {row.alerts.geofence}
                </span>
                <strong className={row.score < 60 ? 'text-danger' : row.score < 80 ? 'text-warn' : 'text-ok'}>{row.score}/100</strong>
              </div>
            ))}
            {(scores?.drivers || []).slice(0, 5).map((row: any) => (
              <div key={row.driverId} className="flex items-center justify-between rounded border border-line p-2">
                <span className="font-semibold text-ink">Driver</span>
                <span className="text-xs text-ink-mute">{row.basis === 'rides' ? 'Based on trips' : 'Based on vehicle alerts'}</span>
                <strong>{row.score}/100</strong>
              </div>
            ))}
            {(!scores?.vehicles?.length && !scores?.drivers?.length) && (
              <div className="text-sm text-ink-mute">No scores yet. They appear after a few days of tracker data.</div>
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Trackers fitted ({devices.length})</CardTitle>
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto text-sm">
            {devices.map((device) => {
              const vehicle = vehicles.find((v: any) => String(v._id) === String(device.vehicleId));
              return (
                <div key={device._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                  <span className="font-semibold text-ink">{vehicle?.registrationNumber || 'Vehicle not linked'}</span>
                  <span className="text-xs text-ink-soft">
                    {PROTOCOL_WORDS[device.protocol] ?? 'Tracker'}{device.provider ? ` · ${device.provider}` : ''}
                  </span>
                  <Badge tone={device.status === 'active' ? 'ok' : 'neutral'}>
                    {device.status === 'active' ? 'Reporting' : 'Not reporting'}
                  </Badge>
                </div>
              );
            })}
            {devices.length === 0 && <div className="text-sm text-ink-mute">No trackers have been added yet.</div>}
          </div>
          {can('vehicles.manage') && (
            <form onSubmit={createDevice} className="mt-3 grid gap-2 sm:grid-cols-2">
              <Select value={deviceForm.vehicleId} onChange={(v) => setDeviceForm({ ...deviceForm, vehicleId: v })} options={vehicles.map((v: any) => ({ value: v._id, label: v.registrationNumber }))} placeholder="Which vehicle?" />
              <Input value={deviceForm.deviceId} onChange={(e) => setDeviceForm({ ...deviceForm, deviceId: e.target.value })} placeholder="Tracker serial number" />
              <Input value={deviceForm.provider} onChange={(e) => setDeviceForm({ ...deviceForm, provider: e.target.value })} placeholder="Tracker company (optional)" />
              <Select value={deviceForm.protocol} onChange={(v) => setDeviceForm({ ...deviceForm, protocol: v })} options={[
                { value: 'webhook', label: 'Company link' },
                { value: 'oem_tls', label: 'Manufacturer link' },
                { value: 'mqtt', label: 'MQTT tracker' },
                { value: 'obd', label: 'OBD plug' },
              ]} />
              <Button type="submit" loading={busy} className="font-bold sm:col-span-2">Add tracker</Button>
            </form>
          )}
        </Card>

        <Card>
          <CardTitle>Areas you watch ({geofences.length})</CardTitle>
          <p className="mt-1 text-xs text-ink-mute">Get an alert when a vehicle enters or leaves one of these areas.</p>
          <div className="mt-3 max-h-40 space-y-2 overflow-y-auto text-sm">
            {geofences.map((fence) => (
              <div key={fence._id} className="flex justify-between rounded border border-line p-2">
                <span className="font-semibold text-ink">{fence.name}</span>
                <span className="text-xs text-ink-mute">
                  {fence.radiusM ? `${Number(fence.radiusM).toLocaleString('en-IN')} m around the point` : 'Area saved'}
                </span>
              </div>
            ))}
            {geofences.length === 0 && <div className="text-sm text-ink-mute">No areas set up yet.</div>}
          </div>
          {can('vehicles.manage') && (
            <form onSubmit={createGeofence} className="mt-3 grid gap-2 sm:grid-cols-2">
              <Input value={fenceForm.name} onChange={(e) => setFenceForm({ ...fenceForm, name: e.target.value })} placeholder="Area name, e.g. Hyderabad depot" />
              <Input value={fenceForm.radiusM} onChange={(e) => setFenceForm({ ...fenceForm, radiusM: e.target.value })} placeholder="Radius in metres" />
              <Input value={fenceForm.centerLat} onChange={(e) => setFenceForm({ ...fenceForm, centerLat: e.target.value })} placeholder="Latitude (from Google Maps)" />
              <Input value={fenceForm.centerLng} onChange={(e) => setFenceForm({ ...fenceForm, centerLng: e.target.value })} placeholder="Longitude (from Google Maps)" />
              <Button type="submit" loading={busy} className="font-bold sm:col-span-2">Add area</Button>
            </form>
          )}
        </Card>
      </div>

      {can('vehicles.manage') && (
        <Card>
          <CardTitle>When should we alert you?</CardTitle>
          <p className="mt-1 text-xs text-ink-mute">These limits apply to every tracked vehicle in the workspace.</p>
          <form onSubmit={saveRules} className="mt-3 grid gap-2 sm:grid-cols-4">
            <label className="text-xs font-semibold text-ink-soft">
              Speeding above (km/h)
              <Input type="number" value={rules.overspeedKph ?? 80} onChange={(e) => setRules({ ...rules, overspeedKph: e.target.value })} placeholder="80" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Idling longer than (minutes)
              <Input type="number" value={rules.idleMinutes ?? 10} onChange={(e) => setRules({ ...rules, idleMinutes: e.target.value })} placeholder="10" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Fuel drops by (%)
              <Input type="number" value={rules.fuelDropPct ?? 15} onChange={(e) => setRules({ ...rules, fuelDropPct: e.target.value })} placeholder="15" />
            </label>
            <Button type="submit" loading={busy} className="font-bold sm:mt-5">Save limits</Button>
          </form>
        </Card>
      )}

      {can('vehicles.manage') && (
        <Card data-testid="telematics-commands">
          <CardTitle>Remote engine control history</CardTitle>
          <p className="mt-1 text-xs text-ink-mute">
            Commands require confirmation and are only complete after the tracker acknowledges them.
          </p>
          <div className="mt-3 max-h-64 space-y-2 overflow-y-auto text-sm">
            {commands.slice(0, 20).map((row: any) => (
              <div key={row._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                <span className="font-semibold text-ink">
                  {row.command === 'immobilize' ? 'Stop engine' : 'Allow engine'} · {row.deviceId || 'device'}
                </span>
                <Badge tone={row.status === 'acknowledged' ? 'ok' : row.status === 'failed' ? 'danger' : 'warn'}>
                  {row.status}
                </Badge>
                <span className="text-xs text-ink-mute">
                  {row.createdAt ? new Date(row.createdAt).toLocaleString() : ''}
                  {row.metadata?.dispatchError ? ` · ${row.metadata.dispatchError}` : ''}
                </span>
              </div>
            ))}
            {commands.length === 0 && <div className="text-sm text-ink-mute">No remote engine commands sent yet.</div>}
          </div>
        </Card>
      )}

      <Card>
        <CardTitle>Trip replay</CardTitle>
        <p className="mt-1 text-xs text-ink-mute">Pick a vehicle and a time window to see the route it took.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <Select value={replayVehicleId} onChange={setReplayVehicleId} options={vehicles.map((v: any) => ({ value: v._id, label: v.registrationNumber }))} placeholder="Which vehicle?" />
          <Input type="datetime-local" value={replayFrom} onChange={(e) => setReplayFrom(e.target.value)} aria-label="From" />
          <Input type="datetime-local" value={replayTo} onChange={(e) => setReplayTo(e.target.value)} aria-label="To" />
          <Button loading={busy} onClick={() => void runReplay()}>Show route</Button>
        </div>
        {replay && (
          <div className="mt-3 text-sm">
            <div className="font-semibold text-ink">
              {replay.positions?.length ?? 0} points · {replay.distanceKm ?? 0} km travelled
            </div>
            <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
              {(replay.positions || []).map((position: any) => (
                <div key={position._id} className="flex justify-between rounded border border-line p-2 text-xs">
                  <span>{position.at ? new Date(position.at).toLocaleString() : '—'}</span>
                  <span>{position.lat ?? '—'}, {position.lng ?? '—'}</span>
                  <span>{position.speedKph ?? 0} km/h</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
