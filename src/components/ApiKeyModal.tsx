import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  Key,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  addApiKeys,
  ApiKeyRecord,
  clearArchiveProxyConfig,
  DEFAULT_ARCHIVE_PROXY_URL,
  getArchiveProxyConfig,
  getStoredApiKeys,
  isArchiveProxyConfigured,
  maskApiKey,
  removeApiKey,
  resetAllKeyStatuses,
  saveArchiveProxyConfig,
  updateApiKeyStatus,
} from '../services/geminiKeyManager';
import { testApiKey, verifyArchiveProxy } from '../services/geminiClient';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeysChanged?: () => void;
}

export function ApiKeyModal({ isOpen, onClose, onKeysChanged }: ApiKeyModalProps) {
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [inputText, setInputText] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [proxyUrl, setProxyUrl] = useState('');
  const [proxyPasscode, setProxyPasscode] = useState('');
  const [preferOwnKey, setPreferOwnKey] = useState(true);
  const [showPasscode, setShowPasscode] = useState(false);
  const [isTestingProxy, setIsTestingProxy] = useState(false);
  const [proxyConnected, setProxyConnected] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (isOpen) {
      setKeys(getStoredApiKeys());
      const p = getArchiveProxyConfig();
      setProxyUrl(p.workerUrl);
      setProxyPasscode(p.passcode);
      setPreferOwnKey(p.preferOwnKeyForSynthesis);
      setProxyConnected(isArchiveProxyConfigured());
      setFeedback(null);
      setInputText('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleAddKeys = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const trimmed = inputText.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', message: 'Please paste or enter at least one Gemini API key.' });
      return;
    }

    const res = addApiKeys(trimmed);
    if (res.added === 0) {
      setFeedback({
        type: 'error',
        message: 'No new valid API keys were added (keys must be at least 10 chars, or were already added).',
      });
    } else {
      setFeedback({
        type: 'success',
        message: `Successfully added ${res.added} key${res.added > 1 ? 's' : ''}! Total active keys: ${res.total}.`,
      });
      setInputText('');
      setKeys(getStoredApiKeys());
      onKeysChanged?.();
    }
  };

  const handleRemove = (id: string) => {
    const updated = removeApiKey(id);
    setKeys(updated);
    onKeysChanged?.();
  };

  const handleTestKey = async (record: ApiKeyRecord) => {
    setTestingId(record.id);
    setFeedback(null);

    const result = await testApiKey(record.key);
    if (result.valid) {
      updateApiKeyStatus(record.id, 'active');
      setFeedback({ type: 'success', message: `Key ${maskApiKey(record.key)} is valid and ready!` });
    } else {
      updateApiKeyStatus(record.id, 'invalid', result.error);
      setFeedback({
        type: 'error',
        message: `Key ${maskApiKey(record.key)} test failed: ${result.error}`,
      });
    }

    setKeys(getStoredApiKeys());
    setTestingId(null);
    onKeysChanged?.();
  };

  const handleTestAll = async () => {
    setIsTestingAll(true);
    setFeedback(null);

    const currentKeys = getStoredApiKeys();
    let passed = 0;
    let failed = 0;

    for (const k of currentKeys) {
      const res = await testApiKey(k.key);
      if (res.valid) {
        updateApiKeyStatus(k.id, 'active');
        passed++;
      } else {
        updateApiKeyStatus(k.id, 'invalid', res.error);
        failed++;
      }
    }

    setKeys(getStoredApiKeys());
    setIsTestingAll(false);
    setFeedback({
      type: failed === 0 ? 'success' : 'error',
      message: `Tested ${currentKeys.length} keys: ${passed} active, ${failed} failed.`,
    });
    onKeysChanged?.();
  };

  const handleResetStatuses = () => {
    const updated = resetAllKeyStatuses();
    setKeys(updated);
    setFeedback({ type: 'success', message: 'All key statuses have been reset to active.' });
    onKeysChanged?.();
  };

  const handleSaveAndVerifyProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setIsTestingProxy(true);

    const check = await verifyArchiveProxy(proxyUrl, proxyPasscode);
    setIsTestingProxy(false);

    if (!check.ok) {
      setProxyConnected(false);
      setFeedback({
        type: 'error',
        message: `Archive Proxy check failed: ${check.error}`,
      });
      return;
    }

    saveArchiveProxyConfig({
      workerUrl: proxyUrl,
      passcode: proxyPasscode,
      preferOwnKeyForSynthesis: preferOwnKey,
    });
    setProxyConnected(true);
    setFeedback({
      type: 'success',
      message: `Connected to Shared Archive Proxy (${check.keyMasksLoaded ?? 0} keys active · ${
        check.fullProxyEnabled
          ? 'Passcode-only + Hybrid Own-Key enabled'
          : 'Hybrid Own-Key retrieval mode'
      }).`,
    });
    onKeysChanged?.();
  };

  const handleDisconnectProxy = () => {
    clearArchiveProxyConfig();
    setProxyUrl(DEFAULT_ARCHIVE_PROXY_URL);
    setProxyPasscode('');
    setProxyConnected(false);
    setFeedback({
      type: 'success',
      message: 'Passcode cleared. Built-in Cloud Archive retrieval remains active when using your Gemini key.',
    });
    onKeysChanged?.();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="api-key-modal-title"
        className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0 bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-100 text-[#1A73E8] flex items-center justify-center shrink-0">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <h2 id="api-key-modal-title" className="text-base font-semibold text-slate-900">
                Gemini API Keys &amp; Shared Archive Proxy
              </h2>
              <p className="text-xs text-slate-500">
                Connect via Shared Proxy passcode or add personal Gemini API keys with random rotation.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content body */}
        <div className="p-6 overflow-y-auto notebook-scroll space-y-6">
          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {feedback.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {/* Shared Cloudflare Archive Proxy */}
          <form
            onSubmit={handleSaveAndVerifyProxy}
            className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-[#1A73E8] shrink-0" />
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Built-in archive.db Cloud Proxy (Active Automatically With 1 Key)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Paste just 1 Gemini key below and full archive.db works immediately (no passcode needed!). Enter passcode only if sharing without a Gemini key.
                  </p>
                </div>
              </div>
              {proxyConnected && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Connected ✓
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="archive-proxy-url" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Worker URL
                </label>
                <input
                  id="archive-proxy-url"
                  type="url"
                  value={proxyUrl}
                  onChange={(e) => setProxyUrl(e.target.value)}
                  placeholder="https://sourcenotebook-archive-proxy.xxx.workers.dev"
                  className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-[#1A73E8]"
                />
              </div>

              <div>
                <label htmlFor="archive-proxy-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Access Passcode
                </label>
                <div className="relative">
                  <input
                    id="archive-proxy-passcode"
                    type={showPasscode ? 'text' : 'password'}
                    value={proxyPasscode}
                    onChange={(e) => setProxyPasscode(e.target.value)}
                    placeholder="Enter shared passcode..."
                    className="w-full text-xs px-2.5 py-1.5 pr-8 rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-[#1A73E8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasscode((v) => !v)}
                    aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showPasscode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={preferOwnKey}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setPreferOwnKey(next);
                    if (proxyConnected) {
                      saveArchiveProxyConfig({
                        workerUrl: proxyUrl,
                        passcode: proxyPasscode,
                        preferOwnKeyForSynthesis: next,
                      });
                    }
                  }}
                  className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                />
                <span>Use my own Gemini key below for final synthesis when added (hybrid mode)</span>
              </label>

              <div className="flex items-center gap-2">
                {(proxyUrl || proxyConnected) && (
                  <button
                    type="button"
                    onClick={handleDisconnectProxy}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isTestingProxy}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#1A73E8] hover:bg-[#1557B0] rounded-lg transition-colors disabled:opacity-50"
                >
                  {isTestingProxy ? 'Connecting...' : 'Verify & Connect Proxy'}
                </button>
              </div>
            </div>
          </form>

          {/* Add keys form */}
          <form onSubmit={handleAddKeys} className="space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="api-keys-input" className="text-xs font-semibold text-slate-700">
                Insert Gemini API Key(s)
              </label>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-xs text-[#1A73E8] hover:underline inline-flex items-center gap-1 font-medium"
              >
                <span>Get a free key from Google AI Studio</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <textarea
              id="api-keys-input"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Paste one or multiple Gemini API keys here (AIzaSy...)...&#10;Separate multiple keys with newlines, commas, or spaces."
              rows={3}
              className="w-full text-xs font-mono p-3 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#1A73E8] focus:border-transparent bg-slate-50/50 resize-y"
            />

            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Keys are stored strictly in your browser (localStorage).</span>
              </p>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1A73E8] hover:bg-[#1557B0] rounded-lg transition-colors shadow-sm shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Key(s)</span>
              </button>
            </div>
          </form>

          {/* Key list */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold text-slate-800">
                  Configured Keys ({keys.length})
                </h3>
                {keys.length > 1 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                    <Zap className="w-3 h-3 text-[#1A73E8]" />
                    Random rotation active
                  </span>
                )}
              </div>

              {keys.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetStatuses}
                    title="Reset all keys to active status"
                    className="text-[11px] text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100"
                  >
                    Reset Statuses
                  </button>
                  <button
                    type="button"
                    onClick={handleTestAll}
                    disabled={isTestingAll}
                    className="inline-flex items-center gap-1 text-[11px] text-[#1A73E8] hover:text-[#1557B0] px-2 py-1 rounded hover:bg-blue-50 font-medium disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isTestingAll ? 'animate-spin' : ''}`} />
                    Test All Keys
                  </button>
                </div>
              )}
            </div>

            {keys.length === 0 ? (
              <div className="text-center py-8 px-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/50">
                <Key className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-medium text-slate-700">No API keys configured yet</p>
                <p className="text-[11px] text-slate-400 mt-1 max-w-sm mx-auto">
                  Add your Gemini API key above to start querying your notebooks and sources. You can add multiple keys for automatic failover.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto notebook-scroll">
                {keys.map((record, index) => {
                  const isTesting = testingId === record.id;
                  let badge = (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Active
                    </span>
                  );
                  if (record.status === 'rate_limited') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                        Rate Limited (429)
                      </span>
                    );
                  } else if (record.status === 'invalid') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-red-50 text-red-700 border border-red-200">
                        Invalid
                      </span>
                    );
                  } else if (record.status === 'error') {
                    badge = (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                        Error
                      </span>
                    );
                  }

                  return (
                    <div
                      key={record.id}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white transition-colors"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="text-xs font-mono font-medium text-slate-400 w-5 text-right">
                          #{index + 1}
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-medium text-slate-800">
                              {maskApiKey(record.key)}
                            </span>
                            {badge}
                          </div>
                          {record.lastError && (
                            <p className="text-[10px] text-red-600 truncate max-w-md mt-0.5">
                              {record.lastError}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleTestKey(record)}
                          disabled={isTesting}
                          title="Test key connection"
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-50"
                        >
                          {isTesting ? 'Testing...' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(record.id)}
                          title="Remove key"
                          aria-label={`Remove key ${maskApiKey(record.key)}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Explanatory footer */}
          <div className="rounded-xl bg-blue-50/60 border border-blue-100 p-3.5 text-xs text-blue-900 space-y-1.5">
            <p className="font-semibold text-blue-950 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-[#1A73E8]" />
              How random rotation and failover works:
            </p>
            <ul className="list-disc pl-4 space-y-1 text-blue-800 text-[11px]">
              <li>Each question or summary picks an active key at random to distribute rate limits.</li>
              <li>If any key encounters a rate limit (429) or transient error, the system automatically and seamlessly tries another key from the pool at random.</li>
              <li>You can paste multiple keys from different Google Cloud projects or accounts to maximize your request capacity.</li>
            </ul>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-100 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
