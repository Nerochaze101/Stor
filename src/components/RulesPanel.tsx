import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { BookOpen, CheckCircle2, FileUp, Save } from 'lucide-react';
import { formatBytes } from '../utils/format';

interface ActiveRule {
  id: string;
  filename: string;
  content: string;
  description: string;
  sizeBytes: number;
  createdAt: string;
}

interface RulesPanelProps {
  token: string;
  refreshTrigger: number;
  onRulesChanged: () => void;
}

export function RulesPanel({ token, refreshTrigger, onRulesChanged }: RulesPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rules, setRules] = useState<ActiveRule[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [filename, setFilename] = useState('rules.md');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/rules', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => ({}))) as { rules?: ActiveRule[]; error?: string };
      if (!res.ok || !data.rules) {
        setError(data.error || 'Failed to load AI rules');
        return;
      }
      setRules(data.rules);
      if (data.rules.length > 0) {
        setSelectedId((prev) => {
          const match = data.rules?.find((r) => r.id === prev) ?? data.rules?.[0];
          if (match) {
            setFilename(match.filename);
            setContent(match.content);
            return match.id;
          }
          return '';
        });
      }
    } catch {
      setError('Network error while loading AI rules');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadRules();
  }, [loadRules, refreshTrigger]);

  const handleSelectRule = (id: string) => {
    setStatusMessage(null);
    setError(null);
    if (!id) {
      setSelectedId('');
      setFilename('rules.md');
      setContent('');
      return;
    }
    const found = rules.find((r) => r.id === id);
    if (found) {
      setSelectedId(found.id);
      setFilename(found.filename);
      setContent(found.content);
    }
  };

  const handleSaveInline = async () => {
    if (!content.trim()) {
      setError('Enter your rules text or upload a rules file before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/admin/rules', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: selectedId || undefined,
          filename: filename.trim() || 'rules.md',
          content,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        rule?: { id: string; filename: string };
        rules?: ActiveRule[];
        error?: string;
      };
      if (!res.ok || !data.rules) {
        setError(data.error || 'Failed to save rules');
        return;
      }
      setRules(data.rules);
      if (data.rule) {
        setSelectedId(data.rule.id);
        setFilename(data.rule.filename);
      }
      setStatusMessage('Rules saved and synced to Claude, ChatGPT, and all MCP/OpenAPI clients.');
      onRulesChanged();
    } catch {
      setError('Network error while saving rules');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadRulesFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingFile(true);
    setError(null);
    setStatusMessage(null);

    const formData = new FormData();
    formData.append('category', 'rules');
    formData.append('tags', 'ai-rules');
    formData.append('description', 'Active AI rules enforced via MCP instructions, get_rules, and /api/ai/rules');
    formData.append('file', file);

    try {
      const res = await fetch('/api/admin/assets', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as { asset?: { id: string }; error?: string };
      if (!res.ok || !data.asset) {
        setError(data.error || 'Failed to upload rules file');
        return;
      }
      setSelectedId(data.asset.id);
      await loadRules();
      setStatusMessage(`Uploaded "${file.name}" and synced to all AI clients (Claude, ChatGPT, MCP & REST).`);
      onRulesChanged();
    } catch {
      setError('Network error while uploading rules file');
    } finally {
      setUploadingFile(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-blue-700" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-900">AI Rules &amp; Instructions</h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {rules.length === 0
              ? 'No active rules yet · upload a rules file or write rules below to enforce them on Claude, ChatGPT, and all AI tools'
              : `${rules.length} active ${rules.length === 1 ? 'rule file' : 'rule files'} · synced automatically to MCP instructions, get_rules, and /api/ai/rules`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.txt,.json,.yaml,.yml,text/*"
            onChange={handleUploadRulesFile}
            className="sr-only"
            aria-label="Upload rules file"
          />
          <button
            type="button"
            disabled={uploadingFile}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            {uploadingFile ? 'Uploading...' : 'Upload Rules File'}
          </button>
        </div>
      </div>

      {rules.length > 0 && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="active-rule-select" className="text-xs font-medium text-slate-600">
              Editing:
            </label>
            <select
              id="active-rule-select"
              value={selectedId}
              onChange={(e) => handleSelectRule(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
            >
              {rules.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.filename} ({formatBytes(r.sizeBytes)})
                </option>
              ))}
              <option value="">+ Add another rules file...</option>
            </select>
          </div>
          {!selectedId && (
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="rules.md"
              aria-label="Rules filename"
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-700 focus:outline-none sm:w-48"
            />
          )}
        </div>
      )}

      <div className="mt-3">
        <textarea
          rows={6}
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            setStatusMessage(null);
          }}
          disabled={loading}
          placeholder="Paste or write your project rules here (e.g., always use 16:9 aspect ratio, 30fps MP4 output, specific camera/lighting constraints, required tags)..."
          aria-label="AI rules content"
          className="block w-full rounded-xl border border-slate-300 bg-slate-50/50 p-3.5 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:bg-white focus:outline-none"
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {statusMessage && (
        <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </p>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-500">
          Any asset with category <span className="font-mono text-slate-700">rules</span> is automatically delivered to
          Claude, ChatGPT, and other AIs via <span className="font-mono text-slate-700">get_rules</span> and{' '}
          <span className="font-mono text-slate-700">GET /api/ai/rules</span>.
        </p>
        <button
          type="button"
          onClick={handleSaveInline}
          disabled={saving || loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {saving ? 'Saving...' : 'Save Rules'}
        </button>
      </div>
    </section>
  );
}
