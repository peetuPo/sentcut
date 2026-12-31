import { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { AuthView } from './components/auth/AuthView.tsx';
import { BillingGate } from './components/billing/BillingGate.tsx';
import { EditorView } from './components/editor/EditorView.tsx';
import { ContactPage } from './components/marketing/ContactPage.tsx';
import { LandingPage } from './components/marketing/LandingPage.tsx';
import { LegalPage } from './components/marketing/LegalPage.tsx';
import { ProjectsView } from './components/projects/ProjectsView.tsx';
import { ToastContainer } from './components/ui/ToastContainer.tsx';
import { getRepository } from './lib/repository.ts';
import { useAuthStore } from './store/authStore.ts';
import { useEditorStore } from './store/editorStore.ts';
import { useLayoutStore } from './store/layoutStore.ts';
import type { ProjectRecord } from './types/project.ts';

function readProjectIdFromHash(): string | null {
  const match = window.location.hash.match(/^#\/project\/([a-zA-Z0-9-]+)$/);
  return match ? match[1] : null;
}

function writeProjectHash(projectId: string | null): void {
  const next = projectId ? `#/project/${projectId}` : '';
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', next || window.location.pathname + window.location.search);
  }
}

function readPublicRoute(): string {
  return window.location.hash.replace(/^#\/?/u, '').split(/[/?]/u)[0] ?? '';
}

export default function App() {
  const [publicRoute, setPublicRoute] = useState(readPublicRoute);
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  const initAuth = useAuthStore((s) => s.init);

  const activeProject = useEditorStore((s) => s.project);
  const openProject = useEditorStore((s) => s.openProject);
  const closeProject = useEditorStore((s) => s.closeProject);

  const loadLayoutForUser = useLayoutStore((s) => s.loadForUser);
  const hadUser = useRef(false);

  useEffect(() => {
    void initAuth();
  }, [initAuth]);

  useEffect(() => {
    const onHashChange = () => setPublicRoute(readPublicRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (
      hadUser.current &&
      !user &&
      publicRoute !== 'privacy' &&
      publicRoute !== 'terms' &&
      publicRoute !== 'contact'
    ) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
      setPublicRoute('');
    }
    hadUser.current = Boolean(user);
  }, [user, publicRoute]);

  useEffect(() => {
    if (!user) {
      closeProject();
      return;
    }

    loadLayoutForUser(user.id);

    // Restore open project from URL hash on page refresh
    const projectId = readProjectIdFromHash();
    if (projectId && !activeProject) {
      const repo = getRepository(user.mode);
      void repo.get(user.id, projectId).then((found) => {
        if (found) {
          openProject(found, user.mode);
        } else {
          writeProjectHash(null);
        }
      });
    }
  }, [user, loadLayoutForUser, closeProject, openProject, activeProject]);

  const handleOpenProject = (project: ProjectRecord) => {
    if (!user) return;
    openProject(project, user.mode);
    writeProjectHash(project.id);
    setPublicRoute('project');
  };

  const handleCloseProject = () => {
    writeProjectHash(null);
    closeProject();
    setPublicRoute('');
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="h-full w-full overflow-hidden bg-[#0B0B0C] text-[#F2F2F3]">
        {publicRoute === 'contact' ? (
          <ContactPage />
        ) : publicRoute === 'privacy' || publicRoute === 'terms' ? (
          <LegalPage kind={publicRoute} />
        ) : !initialized ? (
          <div className="flex h-full w-full items-center justify-center bg-[#0B0B0C]">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#2C2C31] border-t-white" />
          </div>
        ) : !user ? (
          publicRoute === 'signin' || publicRoute === 'signup' ? (
            <AuthView key={publicRoute} initialMode={publicRoute} />
          ) : (
            <LandingPage />
          )
        ) : user.mode === 'supabase' ? (
          <BillingGate>
            {activeProject ? (
              <EditorView onBackToProjects={handleCloseProject} />
            ) : (
              <ProjectsView onOpenProject={handleOpenProject} />
            )}
          </BillingGate>
        ) : activeProject ? (
          <EditorView onBackToProjects={handleCloseProject} />
        ) : (
          <ProjectsView onOpenProject={handleOpenProject} />
        )}
      </div>
      <ToastContainer />
    </MotionConfig>
  );
}
