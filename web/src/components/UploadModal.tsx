import React, { useState, useRef } from 'react';
import { X, Upload, FileText } from 'lucide-react';
import api from '../lib/api';
import { ContactRow } from '../types';

interface Props {
  onClose: () => void;
  onSuccess: () => void;
}

export default function UploadModal({ onClose, onSuccess }: Props) {
  const [step, setStep] = useState<'upload' | 'preview' | 'importing'>('upload');
  const [campaignName, setCampaignName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ContactRow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      const res = await api.get('/api/campaigns/template', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'contact_list_template.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Could not download the template. Please try again.');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setFile(f);
  };

  const handlePreview = async () => {
    if (!file) { setError('Please select a file'); return; }
    if (!campaignName.trim()) { setError('Please enter a campaign name'); return; }
    setError('');
    setLoading(true);

    try {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post('/api/campaigns/preview', form);
      setPreview(data.rows);
      setStep('preview');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to parse file';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleImport = async () => {
    if (!file) return;
    setStep('importing');
    setError('');

    try {
      const form = new FormData();
      form.append('file', file);
      form.append('campaign_name', campaignName);
      await api.post('/api/campaigns/upload', form);
      onSuccess();
    } catch (err: unknown) {
      const e = err as { code?: string; response?: { data?: { error?: string } } };
      // Timeout or network failure — restore the modal so the user can retry
      if (e.code === 'ECONNABORTED' || !e.response) {
        setError('Upload timed out or the server could not be reached. Please try again.');
      } else {
        setError(e.response?.data?.error || 'Upload failed');
      }
      setStep('preview');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">
            {step === 'upload' ? 'Upload Contact List' : step === 'preview' ? 'Preview Contacts' : 'Importing…'}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-6">
          {step === 'upload' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Campaign Name</label>
                <input
                  type="text"
                  className="input"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g. Q1 Sales Outreach"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">File</label>
                <div
                  className="border-2 border-dashed border-gray-300 rounded-lg p-8 text-center cursor-pointer hover:border-primary-400 hover:bg-primary-50 transition-colors"
                  onClick={() => fileRef.current?.click()}
                >
                  {file ? (
                    <div className="flex items-center justify-center gap-2 text-primary-700">
                      <FileText className="w-5 h-5" />
                      <span className="font-medium">{file.name}</span>
                    </div>
                  ) : (
                    <>
                      <Upload className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                      <p className="text-sm text-gray-600">Click to upload Excel (.xlsx) or CSV file</p>
                      <p className="text-xs text-gray-400 mt-1">Required columns: Name, Phone — Optional: Remarks</p>
                    </>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  disabled={downloadingTemplate}
                  className="text-sm text-primary-700 hover:text-primary-800 underline underline-offset-2 disabled:opacity-50"
                >
                  {downloadingTemplate ? 'Downloading…' : 'Download template (.xlsx)'}
                </button>
              </div>

              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600">
                Found <strong>{preview.length}</strong> contacts. Review and confirm to import.
              </p>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <div className="border border-gray-200 rounded-lg overflow-auto max-h-96">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2 font-medium text-gray-700">#</th>
                      <th className="text-left px-4 py-2 font-medium text-gray-700">Name</th>
                      <th className="text-left px-4 py-2 font-medium text-gray-700">Phone</th>
                      <th className="text-left px-4 py-2 font-medium text-gray-700">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.slice(0, 100).map((row, idx) => (
                      <tr key={idx} className="border-t border-gray-100">
                        <td className="px-4 py-2 text-gray-400">{idx + 1}</td>
                        <td className="px-4 py-2 font-medium">{row.name}</td>
                        <td className="px-4 py-2 text-gray-600">{row.phone}</td>
                        <td className="px-4 py-2 text-gray-500 max-w-xs truncate">{row.remarks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 'importing' && (
            <div className="flex items-center justify-center py-8">
              <div className="text-center">
                <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mx-auto mb-4" />
                <p className="text-gray-600">Importing contacts…</p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {step !== 'importing' && (
          <div className="flex justify-end gap-3 p-6 border-t border-gray-200">
            {step === 'preview' && (
              <button className="btn-secondary" onClick={() => setStep('upload')}>
                Back
              </button>
            )}
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            {step === 'upload' && (
              <button className="btn-primary" onClick={handlePreview} disabled={loading}>
                {loading ? 'Parsing…' : 'Preview →'}
              </button>
            )}
            {step === 'preview' && (
              <button className="btn-primary" onClick={handleImport}>
                Import {preview.length} Contacts
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
