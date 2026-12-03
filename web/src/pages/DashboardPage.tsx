import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Upload, Download, Trash2, Clock, Users, ChevronRight } from 'lucide-react';
import api from '../lib/api';
import { Campaign, Contact } from '../types';
import UploadModal from '../components/UploadModal';
import { supabase } from '../lib/supabase';
import { formatDistanceToNow, isPast } from 'date-fns';

interface PendingRecall extends Contact {
  campaigns: { campaign_name: string };
}

export default function DashboardPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [recalls, setRecalls] = useState<PendingRecall[]>([]);
  const [showUpload, setShowUpload] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchData = useCallback(async () => {
    try {
      const [campRes, recallRes] = await Promise.all([
        api.get('/api/campaigns'),
        api.get('/api/call-attempts/pending-recalls'),
      ]);
      setCampaigns(campRes.data);
      setRecalls(recallRes.data);
    } catch {
      setError('Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();

    // Realtime: refresh when campaigns or contacts change
    const channel = supabase
      .channel('dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campaigns' }, fetchData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, fetchData)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchData]);

  const deleteCampaign = async (id: string, name: string) => {
    if (!confirm(`Delete campaign "${name}" and all its contacts?`)) return;
    try {
      await api.delete(`/api/campaigns/${id}`);
      fetchData();
    } catch {
      alert('Failed to delete campaign');
    }
  };

  const downloadCampaign = async (id: string) => {
    try {
      const res = await api.get(`/api/campaigns/${id}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `campaign_${id}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      alert('Download failed. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  return (
    <div className="p-8 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-gray-500 mt-1">Manage your calling campaigns</p>
        </div>
        <button className="btn-primary flex items-center gap-2" onClick={() => setShowUpload(true)}>
          <Plus className="w-4 h-4" />
          New Campaign
        </button>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Pending Recalls */}
      {recalls.length > 0 && (
        <div className="mb-8">
          <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Clock className="w-5 h-5 text-orange-500" />
            Pending Recalls
            <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-orange-100 text-orange-800 font-medium">
              {recalls.length}
            </span>
          </h2>
          <div className="space-y-2">
            {recalls.map((r) => (
              <div
                key={r.id}
                className={`flex items-center justify-between p-4 rounded-lg border ${
                  r.follow_up_at && isPast(new Date(r.follow_up_at))
                    ? 'bg-orange-50 border-orange-200'
                    : 'bg-white border-gray-200'
                }`}
              >
                <div>
                  <p className="font-medium text-gray-900">{r.name}</p>
                  <p className="text-sm text-gray-500">
                    {r.phone_number} · {r.campaigns?.campaign_name}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium text-orange-700">
                    {r.follow_up_at ? formatDistanceToNow(new Date(r.follow_up_at), { addSuffix: true }) : '—'}
                  </p>
                  <Link
                    to={`/campaigns/${r.campaign_id}`}
                    className="text-xs text-primary-600 hover:underline"
                  >
                    View contact →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Campaigns */}
      <div>
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Campaigns</h2>

        {campaigns.length === 0 ? (
          <div className="card text-center py-12">
            <Upload className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 mb-4">No campaigns yet. Upload an Excel or CSV file to get started.</p>
            <button className="btn-primary" onClick={() => setShowUpload(true)}>
              Upload Contact List
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {campaigns.map((c) => {
              const count = c.contacts?.[0]?.count ?? 0;
              return (
                <div key={c.id} className="card flex items-center justify-between p-5">
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 bg-primary-100 rounded-lg flex items-center justify-center">
                      <Users className="w-5 h-5 text-primary-600" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">{c.campaign_name}</h3>
                      <p className="text-sm text-gray-500">
                        {count} contact{count !== 1 ? 's' : ''} · Created {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => downloadCampaign(c.id)}
                      className="btn-secondary flex items-center gap-1.5"
                      title="Download Excel"
                    >
                      <Download className="w-4 h-4" />
                      Download
                    </button>
                    <button
                      onClick={() => deleteCampaign(c.id, c.campaign_name)}
                      className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      title="Delete campaign"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <Link
                      to={`/campaigns/${c.id}`}
                      className="btn-primary flex items-center gap-1.5"
                    >
                      View
                      <ChevronRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showUpload && (
        <UploadModal onClose={() => setShowUpload(false)} onSuccess={() => { setShowUpload(false); fetchData(); }} />
      )}
    </div>
  );
}
