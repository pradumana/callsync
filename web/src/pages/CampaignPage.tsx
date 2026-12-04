import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft, Download, Phone, ChevronDown, ChevronUp,
  CheckCircle, SkipForward, Clock, RotateCcw, Pencil, X, Check, FileSpreadsheet
} from 'lucide-react';
import api from '../lib/api';
import { Campaign, Contact, CallAttempt } from '../types';
import CallAttemptModal from '../components/CallAttemptModal';
import { supabase } from '../lib/supabase';
import { format, formatDistanceToNow } from 'date-fns';

type StatusFilter = 'all' | 'pending' | 'called' | 'completed' | 'skipped';

function StatusBadge({ status }: { status: Contact['status'] }) {
  const cls = {
    pending: 'badge-pending',
    called: 'badge-called',
    completed: 'badge-completed',
    skipped: 'badge-skipped',
  }[status];
  return <span className={cls}>{status}</span>;
}

function OutcomeBadge({ outcome }: { outcome: CallAttempt['outcome'] }) {
  const styles: Record<CallAttempt['outcome'], string> = {
    connected: 'bg-green-100 text-green-800',
    completed: 'bg-blue-100 text-blue-800',
    no_answer: 'bg-yellow-100 text-yellow-800',
    busy: 'bg-orange-100 text-orange-800',
    callback: 'bg-purple-100 text-purple-800',
    wrong_number: 'bg-red-100 text-red-800',
  };
  const labels: Record<CallAttempt['outcome'], string> = {
    connected: 'Connected',
    completed: 'Completed',
    no_answer: 'No Answer',
    busy: 'Busy',
    callback: 'Callback',
    wrong_number: 'Wrong #',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${styles[outcome]}`}>
      {labels[outcome]}
    </span>
  );
}

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [logContact, setLogContact] = useState<Contact | null>(null);
  const [editRemarksId, setEditRemarksId] = useState<string | null>(null);
  const [editRemarksValue, setEditRemarksValue] = useState('');
  const [savingRemarks, setSavingRemarks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showExportMenu, setShowExportMenu] = useState(false);

  const fetchData = useCallback(async () => {
    if (!id) return;
    try {
      const [campRes, conRes] = await Promise.all([
        api.get(`/api/campaigns/${id}`),
        api.get(`/api/contacts/campaign/${id}`),
      ]);
      setCampaign(campRes.data);
      setContacts(conRes.data);
    } catch {
      setError('Failed to load campaign');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();

    const channel = supabase
      .channel(`campaign-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'call_attempts' }, fetchData)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchData, id]);

  const updateStatus = async (contact: Contact, status: Contact['status']) => {
    try {
      await api.patch(`/api/contacts/${contact.id}/status`, { status });
      fetchData();
    } catch {
      alert('Failed to update status');
    }
  };

  const startEditRemarks = (contact: Contact) => {
    setEditRemarksId(contact.id);
    setEditRemarksValue(contact.original_remarks ?? '');
  };

  const cancelEditRemarks = () => {
    setEditRemarksId(null);
    setEditRemarksValue('');
  };

  const saveRemarks = async (contactId: string) => {
    setSavingRemarks(true);
    try {
      await api.patch(`/api/contacts/${contactId}/remarks`, { original_remarks: editRemarksValue });
      setEditRemarksId(null);
      fetchData();
    } catch {
      alert('Failed to save remarks');
    } finally {
      setSavingRemarks(false);
    }
  };

  const downloadExcel = async () => {
    setShowExportMenu(false);
    try {
      const res = await api.get(`/api/campaigns/${id}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(campaign?.campaign_name ?? 'campaign').replace(/[^a-z0-9]/gi, '_')}_export.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      alert('Download failed. Please try again.');
    }
  };

  const downloadCSV = async () => {
    setShowExportMenu(false);
    try {
      const res = await api.get(`/api/campaigns/${id}/download/csv`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(campaign?.campaign_name ?? 'campaign').replace(/[^a-z0-9]/gi, '_')}_export.csv`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      alert('CSV download failed. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="p-8">
        <p className="text-red-600">{error || 'Campaign not found'}</p>
        <Link to="/" className="text-primary-600 hover:underline mt-2 block">← Back</Link>
      </div>
    );
  }

  const filtered = contacts.filter((c) => filter === 'all' || c.status === filter);

  const counts = {
    total: contacts.length,
    pending: contacts.filter((c) => c.status === 'pending').length,
    called: contacts.filter((c) => c.status === 'called').length,
    completed: contacts.filter((c) => c.status === 'completed').length,
    skipped: contacts.filter((c) => c.status === 'skipped').length,
  };
  const doneCount = counts.completed + counts.called;
  const progress = counts.total > 0 ? Math.round((doneCount / counts.total) * 100) : 0;

  return (
    <div className="p-8 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-4 mb-6">
        <Link to="/" className="text-gray-400 hover:text-gray-600">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-gray-900">{campaign.campaign_name}</h1>
          <p className="text-sm text-gray-500 mt-0.5">{counts.total} contacts</p>
        </div>
        {/* Export dropdown */}
        <div className="relative">
          <button
            onClick={() => setShowExportMenu((v) => !v)}
            className="btn-secondary flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Export
            <ChevronDown className="w-3 h-3" />
          </button>
          {showExportMenu && (
            <>
              {/* Click-outside overlay */}
              <div
                className="fixed inset-0 z-10"
                onClick={() => setShowExportMenu(false)}
              />
              <div className="absolute right-0 mt-1 w-52 bg-white rounded-lg shadow-lg border border-gray-200 z-20 overflow-hidden">
                <button
                  onClick={downloadExcel}
                  className="w-full text-left px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-3"
                >
                  <Download className="w-4 h-4 text-green-600" />
                  <div>
                    <p className="font-medium">Download Excel</p>
                    <p className="text-xs text-gray-400">.xlsx file</p>
                  </div>
                </button>
                <div className="border-t border-gray-100" />
                <button
                  onClick={downloadCSV}
                  className="w-full text-left px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-3"
                >
                  <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                  <div>
                    <p className="font-medium">Export for Google Sheets</p>
                    <p className="text-xs text-gray-400">.csv file — import into Sheets</p>
                  </div>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Progress */}
      <div className="card mb-6">
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm font-medium text-gray-700">Campaign Progress</span>
          <span className="text-sm font-bold text-primary-600">{progress}%</span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-2 mb-4">
          <div
            className="bg-primary-600 h-2 rounded-full transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="grid grid-cols-4 gap-4 text-center">
          {[
            { label: 'Pending', value: counts.pending, color: 'text-yellow-600' },
            { label: 'Called', value: counts.called, color: 'text-blue-600' },
            { label: 'Completed', value: counts.completed, color: 'text-green-600' },
            { label: 'Skipped', value: counts.skipped, color: 'text-gray-500' },
          ].map((s) => (
            <div key={s.label}>
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-gray-500">{s.label}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-1 mb-4 bg-gray-100 p-1 rounded-lg w-fit">
        {(['all', 'pending', 'called', 'completed', 'skipped'] as StatusFilter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors capitalize ${
              filter === f ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {f} {f === 'all' ? `(${counts.total})` : `(${counts[f as keyof typeof counts]})`}
          </button>
        ))}
      </div>

      {/* Contact Table */}
      <div className="card p-0 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-gray-500">No contacts match this filter.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">#</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Name</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Phone</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Status</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Calls</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Follow-up</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((contact) => (
                <React.Fragment key={contact.id}>
                  <tr className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-400">{contact.sort_order + 1}</td>
                    <td className="px-4 py-3">
                      <div>
                        <button
                          className="font-medium text-gray-900 hover:text-primary-600 flex items-center gap-1"
                          onClick={() => setExpandedId(expandedId === contact.id ? null : contact.id)}
                        >
                          {contact.name}
                          {expandedId === contact.id ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                        {/* Inline remarks editor */}
                        {editRemarksId === contact.id ? (
                          <div className="mt-1 flex items-center gap-1">
                            <input
                              autoFocus
                              className="text-xs border border-gray-300 rounded px-2 py-1 w-48 focus:outline-none focus:ring-1 focus:ring-primary-500"
                              value={editRemarksValue}
                              onChange={(e) => setEditRemarksValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') saveRemarks(contact.id);
                                if (e.key === 'Escape') cancelEditRemarks();
                              }}
                            />
                            <button
                              onClick={() => saveRemarks(contact.id)}
                              disabled={savingRemarks}
                              className="p-1 text-green-600 hover:bg-green-50 rounded"
                              title="Save"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              onClick={cancelEditRemarks}
                              className="p-1 text-gray-400 hover:bg-gray-100 rounded"
                              title="Cancel"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 group mt-0.5">
                            {contact.original_remarks && (
                              <p className="text-xs text-gray-500 max-w-xs truncate">
                                {contact.original_remarks}
                              </p>
                            )}
                            <button
                              onClick={() => startEditRemarks(contact)}
                              className="opacity-0 group-hover:opacity-100 p-0.5 text-gray-400 hover:text-primary-600 rounded transition-opacity"
                              title="Edit remarks"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-600 font-mono">{contact.phone_number}</td>
                    <td className="px-4 py-3"><StatusBadge status={contact.status} /></td>
                    <td className="px-4 py-3 text-gray-600">{contact.call_attempts?.length ?? 0}</td>
                    <td className="px-4 py-3 text-xs text-gray-500">
                      {contact.follow_up_at
                        ? formatDistanceToNow(new Date(contact.follow_up_at), { addSuffix: true })
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setLogContact(contact)}
                          className="p-1.5 text-gray-400 hover:text-primary-600 hover:bg-primary-50 rounded-lg"
                          title="Log call"
                        >
                          <Phone className="w-4 h-4" />
                        </button>
                        {contact.status !== 'completed' && (
                          <button
                            onClick={() => updateStatus(contact, 'completed')}
                            className="p-1.5 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg"
                            title="Mark completed"
                          >
                            <CheckCircle className="w-4 h-4" />
                          </button>
                        )}
                        {contact.status !== 'skipped' && (
                          <button
                            onClick={() => updateStatus(contact, 'skipped')}
                            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg"
                            title="Skip"
                          >
                            <SkipForward className="w-4 h-4" />
                          </button>
                        )}
                        {contact.status === 'skipped' && (
                          <button
                            onClick={() => updateStatus(contact, 'pending')}
                            className="p-1.5 text-gray-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg"
                            title="Reset to pending"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {/* Expanded history */}
                  {expandedId === contact.id && (
                    <tr>
                      <td colSpan={7} className="bg-gray-50 px-4 py-4 border-b border-gray-200">
                        {!contact.call_attempts || contact.call_attempts.length === 0 ? (
                          <p className="text-sm text-gray-500 italic">No call attempts yet.</p>
                        ) : (
                          <div className="space-y-2">
                            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Call History</p>
                            {contact.call_attempts
                              .slice()
                              .sort((a, b) => a.attempt_number - b.attempt_number)
                              .map((att) => (
                                <div key={att.id} className="flex items-start gap-4 bg-white rounded-lg p-3 border border-gray-200">
                                  <div className="text-xs text-gray-400 w-6 text-center pt-0.5">#{att.attempt_number}</div>
                                  <div className="flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                      <OutcomeBadge outcome={att.outcome} />
                                      <span className="text-xs text-gray-500">
                                        {format(new Date(att.call_date), 'dd MMM yyyy, HH:mm')}
                                      </span>
                                      {att.duration_seconds && (
                                        <span className="text-xs text-gray-500">
                                          · {Math.floor(att.duration_seconds / 60)}m {att.duration_seconds % 60}s
                                        </span>
                                      )}
                                    </div>
                                    {att.remarks && <p className="text-sm text-gray-700">{att.remarks}</p>}
                                    {att.follow_up_at && (
                                      <p className="text-xs text-orange-600 mt-1 flex items-center gap-1">
                                        <Clock className="w-3 h-3" />
                                        Follow-up: {format(new Date(att.follow_up_at), 'dd MMM yyyy, HH:mm')}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {logContact && (
        <CallAttemptModal
          contact={logContact}
          onClose={() => setLogContact(null)}
          onSuccess={() => { setLogContact(null); fetchData(); }}
        />
      )}
    </div>
  );
}
