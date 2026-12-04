import React, { useState } from 'react';
import { X, Clock } from 'lucide-react';
import api from '../lib/api';
import { Contact, CallAttempt } from '../types';
import { format, addMinutes, addHours, addDays } from 'date-fns';

interface Props {
  contact: Contact;
  onClose: () => void;
  onSuccess: () => void;
}

type Outcome = CallAttempt['outcome'];

const OUTCOMES: { value: Outcome; label: string; color: string }[] = [
  { value: 'connected', label: 'Connected', color: 'bg-green-100 text-green-800 border-green-200' },
  { value: 'completed', label: 'Completed', color: 'bg-blue-100 text-blue-800 border-blue-200' },
  { value: 'no_answer', label: 'No Answer', color: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  { value: 'busy', label: 'Busy', color: 'bg-orange-100 text-orange-800 border-orange-200' },
  { value: 'callback', label: 'Callback Requested', color: 'bg-purple-100 text-purple-800 border-purple-200' },
  { value: 'wrong_number', label: 'Wrong Number', color: 'bg-red-100 text-red-800 border-red-200' },
];

const RECALL_OPTIONS = [
  { label: '30 minutes', getDate: () => addMinutes(new Date(), 30) },
  { label: '2 hours', getDate: () => addHours(new Date(), 2) },
  { label: 'Tomorrow', getDate: () => addDays(new Date(), 1) },
];

export default function CallAttemptModal({ contact, onClose, onSuccess }: Props) {
  const [outcome, setOutcome] = useState<Outcome>('connected');
  const [remarks, setRemarks] = useState('');
  const [duration, setDuration] = useState('');
  const [scheduleRecall, setScheduleRecall] = useState(false);
  const [recallTime, setRecallTime] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const setQuickRecall = (getDate: () => Date) => {
    const d = getDate();
    setRecallTime(format(d, "yyyy-MM-dd'T'HH:mm"));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // callback must have a recall time
    if (outcome === 'callback' && (!scheduleRecall || !recallTime)) {
      setScheduleRecall(true);
      setError('Please set a recall time for Callback Requested.');
      return;
    }

    const durationNum = duration ? parseInt(duration, 10) : undefined;
    if (durationNum !== undefined && (isNaN(durationNum) || durationNum < 0 || durationNum > 86400)) {
      setError('Duration must be a number between 0 and 86400 seconds.');
      return;
    }

    setLoading(true);

    try {
      await api.post(`/api/call-attempts/contact/${contact.id}`, {
        outcome,
        remarks: remarks.trim() || undefined,
        duration_seconds: durationNum,
        follow_up_at: scheduleRecall && recallTime ? new Date(recallTime).toISOString() : undefined,
      });
      onSuccess();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Log Call Attempt</h2>
            <p className="text-sm text-gray-500 mt-0.5">{contact.name} · {contact.phone_number}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Outcome */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Outcome</label>
            <div className="grid grid-cols-2 gap-2">
              {OUTCOMES.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => {
                    setOutcome(o.value);
                    // callback always needs a recall time — open the section automatically
                    if (o.value === 'callback') setScheduleRecall(true);
                  }}
                  className={`text-sm px-3 py-2 rounded-lg border font-medium transition-all ${
                    outcome === o.value ? o.color + ' border-current' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {/* Remarks */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Remarks</label>
            <textarea
              className="input resize-none"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Notes about this call…"
            />
          </div>

          {/* Duration */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Duration (seconds, optional)</label>
            <input
              type="number"
              className="input"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="e.g. 120"
              min="0"
            />
          </div>

          {/* Recall */}
          <div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleRecall}
                onChange={(e) => setScheduleRecall(e.target.checked)}
                className="rounded border-gray-300"
              />
              <span className="text-sm font-medium text-gray-700">Schedule recall</span>
            </label>

            {scheduleRecall && (
              <div className="mt-3 space-y-3">
                <div className="flex gap-2 flex-wrap">
                  {RECALL_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setQuickRecall(opt.getDate)}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-gray-100 hover:bg-gray-200 rounded-lg font-medium"
                    >
                      <Clock className="w-3 h-3" />
                      {opt.label}
                    </button>
                  ))}
                </div>
                <input
                  type="datetime-local"
                  className="input"
                  value={recallTime}
                  onChange={(e) => setRecallTime(e.target.value)}
                />
              </div>
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Saving…' : 'Save Attempt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
