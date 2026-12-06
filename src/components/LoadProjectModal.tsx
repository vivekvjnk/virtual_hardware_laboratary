import React, { useState } from 'react';
import type { RecentProject } from '../types/dashboard';
import { X, FolderOpen, CheckCircle, AlertTriangle, Loader2, ArrowRight } from 'lucide-react';

interface LoadProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: RecentProject[];
  onSelectProject: (projectId: string) => Promise<void> | void;
}

export const LoadProjectModal: React.FC<LoadProjectModalProps> = ({
  isOpen,
  onClose,
  projects,
  onSelectProject,
}) => {
  const [customPath, setCustomPath] = useState('');
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSelect = async (projectId: string) => {
    setLoadingProjectId(projectId);
    setErrorMessage(null);
    try {
      await onSelectProject(projectId);
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || `Failed to load project '${projectId}'`);
    } finally {
      setLoadingProjectId(null);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPath.trim()) return;
    await handleSelect(customPath.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="relative flex max-h-[85vh] w-full max-w-2xl flex-col rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="border-b border-slate-800 p-6">
          <button
            onClick={onClose}
            className="absolute right-6 top-6 text-slate-400 hover:text-white"
          >
            <X size={20} />
          </button>
          <p className="text-xs uppercase tracking-[0.24em] text-violet-400">Workspace Projects</p>
          <h2 className="mt-1 text-2xl font-bold text-white">Load Existing VHL Project</h2>
          <p className="mt-1 text-sm text-slate-400">
            Select a verified VHL bare-repo project from the workspace or open a custom project directory.
          </p>
        </div>

        {errorMessage && (
          <div className="mx-6 mt-4 flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Project List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Discovered Projects in Workspace ({projects.length})
          </p>

          {projects.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950 p-8 text-center text-slate-500">
              No projects discovered in the current workspace directory.
            </div>
          ) : (
            projects.map((proj) => {
              const isValid = proj.isValid !== false;
              const isLoading = loadingProjectId === proj.id;

              return (
                <div
                  key={proj.id}
                  className={`flex items-center justify-between rounded-2xl border p-4 transition ${
                    isValid
                      ? 'border-slate-800 bg-slate-950/70 hover:border-violet-500/50 hover:bg-slate-950'
                      : 'border-rose-950/40 bg-slate-950/40 opacity-70'
                  }`}
                >
                  <div className="min-w-0 flex-1 pr-4">
                    <div className="flex items-center gap-2">
                      <FolderOpen size={16} className={isValid ? 'text-violet-400' : 'text-slate-500'} />
                      <span className="font-semibold text-white truncate">{proj.name || proj.id}</span>
                      {isValid ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400 border border-emerald-500/20">
                          <CheckCircle size={12} />
                          <span>Valid VHL Project</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-400 border border-rose-500/20">
                          <AlertTriangle size={12} />
                          <span>Invalid Structure</span>
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-slate-400">
                      <span>{proj.modules} Modules</span>
                      <span>•</span>
                      <span>Last opened: {proj.lastOpened}</span>
                      <span>•</span>
                      <span>Status: {proj.status}</span>
                    </div>
                  </div>

                  <div>
                    {isValid ? (
                      <button
                        type="button"
                        onClick={() => handleSelect(proj.id)}
                        disabled={isLoading || loadingProjectId !== null}
                        className="flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 active:scale-95 disabled:opacity-50"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            <span>Loading...</span>
                          </>
                        ) : (
                          <>
                            <span>Load</span>
                            <ArrowRight size={14} />
                          </>
                        )}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500 italic">Not Loadable</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Custom Load Input */}
        <div className="border-t border-slate-800 bg-slate-950/50 p-6 rounded-b-3xl">
          <form onSubmit={handleCustomSubmit} className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Or Load by Path / Project ID
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="e.g. bms-project or /full/path/to/project"
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                disabled={loadingProjectId !== null}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!customPath.trim() || loadingProjectId !== null}
                className="flex items-center gap-1.5 rounded-xl bg-slate-800 px-5 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
              >
                {loadingProjectId === customPath.trim() ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <span>Load</span>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
export default LoadProjectModal;
