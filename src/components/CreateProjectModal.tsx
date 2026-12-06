import React, { useState, useRef } from 'react';
import { X, GitBranch, FolderPlus, Upload, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';

interface CreateProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (projectId: string) => void;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const [mode, setMode] = useState<'git' | 'local'>('git');
  const [gitUrl, setGitUrl] = useState('');
  const [projectName, setProjectName] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (mode === 'git') {
      if (!gitUrl.trim()) {
        setErrorMessage('Please provide a Git repository URL');
        return;
      }

      setIsSubmitting(true);
      setStatusMessage('Cloning bare repository and materializing worktrees...');

      try {
        const response = await fetch('/api/clone-project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            git_url: gitUrl.trim(),
            project_name: projectName.trim() || undefined,
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to clone repository');
        }

        setStatusMessage('Project bootstrapped successfully! Redirecting...');
        setTimeout(() => {
          onSuccess(data.project_id);
          onClose();
          resetForm();
        }, 600);
      } catch (err: any) {
        setErrorMessage(err.message || 'Error bootstrapping project from Git');
      } finally {
        setIsSubmitting(false);
      }
    } else {
      if (!projectName.trim()) {
        setErrorMessage('Please provide a project name');
        return;
      }

      setIsSubmitting(true);
      setStatusMessage('Initializing bare repository and root assembly worktree...');

      try {
        let response: Response;
        if (zipFile) {
          const formData = new FormData();
          formData.append('project_name', projectName.trim());
          formData.append('file', zipFile);
          response = await fetch('/api/create-project', {
            method: 'POST',
            body: formData,
          });
        } else {
          response = await fetch('/api/create-project', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_name: projectName.trim(),
            }),
          });
        }

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to create project');
        }

        setStatusMessage('Project created successfully! Redirecting...');
        setTimeout(() => {
          onSuccess(data.project_id);
          onClose();
          resetForm();
        }, 600);
      } catch (err: any) {
        setErrorMessage(err.message || 'Error creating project');
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const resetForm = () => {
    setGitUrl('');
    setProjectName('');
    setZipFile(null);
    setStatusMessage(null);
    setErrorMessage(null);
    setIsSubmitting(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-xl rounded-3xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <button
          onClick={onClose}
          disabled={isSubmitting}
          className="absolute right-6 top-6 text-slate-400 hover:text-white disabled:opacity-50"
        >
          <X size={20} />
        </button>

        <div className="mb-6">
          <p className="text-xs uppercase tracking-[0.24em] text-violet-400">Workspace Management</p>
          <h2 className="mt-1 text-2xl font-bold text-white">Create / Bootstrap Project</h2>
          <p className="mt-2 text-sm text-slate-400">
            Standardize your VHL workspace with bare-repo Git tracking, assembly roots, and autonomous module worktrees.
          </p>
        </div>

        {/* Tab Selection */}
        <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl bg-slate-950 p-1.5 border border-slate-800">
          <button
            type="button"
            onClick={() => { setMode('git'); setErrorMessage(null); }}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition ${
              mode === 'git'
                ? 'bg-violet-600 text-white shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <GitBranch size={16} />
            <span>Clone from Git</span>
          </button>
          <button
            type="button"
            onClick={() => { setMode('local'); setErrorMessage(null); }}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition ${
              mode === 'local'
                ? 'bg-violet-600 text-white shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FolderPlus size={16} />
            <span>New Local Project</span>
          </button>
        </div>

        {errorMessage && (
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div className="mb-4 flex items-center gap-3 rounded-2xl border border-violet-500/30 bg-violet-500/10 p-4 text-sm text-violet-300">
            {isSubmitting ? (
              <Loader2 size={18} className="animate-spin text-violet-400" />
            ) : (
              <CheckCircle2 size={18} className="text-emerald-400" />
            )}
            <span>{statusMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'git' ? (
            <>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Git Repository URL <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. git@github.com:vivekvjnk/bms-project.git"
                  value={gitUrl}
                  onChange={(e) => setGitUrl(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none disabled:opacity-50"
                  required
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  Supports SSH (git@github.com:...) or HTTPS URLs. Automatically checks out root assembly and all module feature branches into dedicated worktrees.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Project Workspace Name <span className="text-slate-500">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="Defaults to repository name (e.g. bms-project)"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none disabled:opacity-50"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Project Name <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. power-stage-controller"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none disabled:opacity-50"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Initial Baseline Archive <span className="text-slate-500">(Optional .zip)</span>
                </label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-6 text-center transition hover:border-violet-500/50 hover:bg-slate-950"
                >
                  <Upload size={24} className="text-slate-400 mb-2" />
                  <p className="text-sm font-medium text-white">
                    {zipFile ? zipFile.name : 'Click to select project ZIP baseline'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {zipFile ? `${(zipFile.size / 1024).toFixed(1)} KB` : 'Unpacked into root worktree on initialization'}
                  </p>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={(e) => setZipFile(e.target.files?.[0] || null)}
                    accept=".zip"
                    className="hidden"
                  />
                </div>
              </div>
            </>
          )}

          <div className="mt-8 flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-2xl border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-2 rounded-2xl bg-violet-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 active:scale-95 disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Provisioning...</span>
                </>
              ) : mode === 'git' ? (
                <span>Clone & Bootstrap</span>
              ) : (
                <span>Create Project</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
export default CreateProjectModal;
