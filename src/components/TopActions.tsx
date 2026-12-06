import { useState } from 'react';
import type { HeroAction, RecentProject } from '../types/dashboard';
import CreateModuleModal from './CreateModuleModal';
import CreateProjectModal from './CreateProjectModal';
import LoadProjectModal from './LoadProjectModal';
import { Plus, Sparkles, FolderDown } from 'lucide-react';

interface TopActionsProps {
  actions: HeroAction[];
  isIdentified: boolean;
  onProjectBootstrapped: (projectId: string) => void;
  onSelectProject: (projectId: string) => Promise<void> | void;
  recentProjects?: RecentProject[];
  projectId?: string | null;
  onModuleCreated?: () => void;
  onUpload?: (projectName: string, file: File) => void;
}

const variantStyles = {
  primary: 'bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-950/40',
  secondary: 'border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100',
};

export default function TopActions({
  actions,
  isIdentified,
  onProjectBootstrapped,
  onSelectProject,
  recentProjects = [],
  projectId,
  onModuleCreated,
}: TopActionsProps) {
  const [isCreateProjectModalOpen, setIsCreateProjectModalOpen] = useState(false);
  const [isLoadProjectModalOpen, setIsLoadProjectModalOpen] = useState(false);
  const [isCreateModuleModalOpen, setIsCreateModuleModalOpen] = useState(false);

  const handleActionClick = (actionId: string) => {
    if (actionId === 'create-project') {
      setIsCreateProjectModalOpen(true);
    } else if (actionId === 'load-project') {
      setIsLoadProjectModalOpen(true);
    }
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="col-span-2 mb-2 flex items-center justify-between text-sm text-slate-400">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${isIdentified ? 'bg-emerald-500 shadow-sm shadow-emerald-500/50' : 'bg-rose-500'}`}></span>
          <span>{isIdentified ? 'Substrate Engine Connected' : 'Substrate Engine Offline'}</span>
        </div>
        <span className="text-xs text-slate-500">Universal Bare-Repo Worktree Architecture</span>
      </div>
      
      {projectId && (
        <div className="rounded-3xl border border-blue-800/50 bg-blue-900/20 p-6 shadow-xl shadow-slate-950/30">
          <div className="flex items-center justify-between gap-4 text-sm text-slate-400">
            <span className="uppercase tracking-[0.24em] text-blue-500 font-semibold text-xs">Active Workspace Project</span>
            <span className="rounded-full bg-blue-900/40 px-3 py-1 text-xs uppercase tracking-[0.2em] text-blue-400 border border-blue-800/50">
              In Progress
            </span>
          </div>
          <h2 className="mt-4 text-2xl font-semibold text-white">Add Functional Module</h2>
          <p className="mt-2 text-slate-400 text-sm">Expand circuit design with autonomous MESH triad clusters (Archy, Librarian, Ana).</p>
          
          <button
            type="button"
            onClick={() => setIsCreateModuleModalOpen(true)}
            className="mt-8 inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 active:scale-95"
          >
            <Plus size={18} />
            <span>Create Module</span>
          </button>
        </div>
      )}

      {actions.map((action) => (
        <div
          key={action.id}
          className="rounded-3xl border border-slate-800 bg-slate-950/95 p-6 shadow-xl shadow-slate-950/30 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-4 text-sm text-slate-400">
              <span className="uppercase tracking-[0.24em] text-slate-500 text-xs font-semibold">Workspace</span>
              <span className="rounded-full bg-slate-900 px-3 py-1 text-xs uppercase tracking-[0.2em] text-slate-300 border border-slate-800">
                {action.variant === 'primary' ? 'New / Git' : 'Open'}
              </span>
            </div>
            <h2 className="mt-4 text-2xl font-semibold text-white">{action.title}</h2>
            <p className="mt-2 text-slate-400 text-sm">{action.description}</p>
          </div>
          
          <button
            type="button"
            onClick={() => handleActionClick(action.id)}
            className={`mt-8 inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold transition active:scale-95 ${variantStyles[action.variant]}`}
          >
            {action.id === 'create-project' ? <Sparkles size={16} /> : <FolderDown size={16} />}
            <span>{action.cta}</span>
          </button>
        </div>
      ))}

      {/* Modals */}
      <CreateProjectModal
        isOpen={isCreateProjectModalOpen}
        onClose={() => setIsCreateProjectModalOpen(false)}
        onSuccess={(newProjectId) => onProjectBootstrapped(newProjectId)}
      />

      <LoadProjectModal
        isOpen={isLoadProjectModalOpen}
        onClose={() => setIsLoadProjectModalOpen(false)}
        projects={recentProjects}
        onSelectProject={onSelectProject}
      />

      {projectId && (
        <CreateModuleModal
          isOpen={isCreateModuleModalOpen}
          onClose={() => setIsCreateModuleModalOpen(false)}
          projectId={projectId}
          onSuccess={() => onModuleCreated?.()}
        />
      )}
    </div>
  );
}
