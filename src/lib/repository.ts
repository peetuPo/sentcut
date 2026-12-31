import { SCHEMA_VERSION } from '../config/app.ts';
import {
  createDefaultScript,
  createDefaultSettings,
  createDefaultTimeline,
  normalizeProjectRecord,
} from './schemas.ts';
import { supabase } from './supabase.ts';
import type { ProjectRecord } from '../types/project.ts';

export class ProjectConflictError extends Error {
  readonly remoteProject: ProjectRecord;

  constructor(remoteProject: ProjectRecord) {
    super('A newer version of this project was saved in another tab or window.');
    this.name = 'ProjectConflictError';
    this.remoteProject = remoteProject;
  }
}

export interface SaveProjectInput {
  id: string;
  title: string;
  script: ProjectRecord['script'];
  settings: ProjectRecord['settings'];
  timeline: ProjectRecord['timeline'];
  expectedUpdatedAt: string;
  force?: boolean;
}

export interface ProjectRepository {
  list(userId: string): Promise<ProjectRecord[]>;
  get(userId: string, projectId: string): Promise<ProjectRecord | null>;
  create(userId: string, title?: string): Promise<ProjectRecord>;
  restore(project: ProjectRecord): Promise<ProjectRecord>;
  duplicate(userId: string, projectId: string): Promise<ProjectRecord>;
  rename(userId: string, projectId: string, title: string): Promise<ProjectRecord>;
  save(userId: string, input: SaveProjectInput): Promise<ProjectRecord>;
  remove(userId: string, projectId: string): Promise<void>;
}

const LOCAL_PROJECTS_PREFIX = 'mvs.projects.v1.';

function readLocalProjects(userId: string): ProjectRecord[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_PROJECTS_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Partial<ProjectRecord> & { id: string; user_id: string } =>
        Boolean(item && typeof item === 'object' && 'id' in item)
      )
      .map((item) => normalizeProjectRecord({ ...item, user_id: userId }));
  } catch {
    return [];
  }
}

function writeLocalProjects(userId: string, projects: ProjectRecord[]): void {
  localStorage.setItem(`${LOCAL_PROJECTS_PREFIX}${userId}`, JSON.stringify(projects));
}

export function clearLocalProjects(userId: string): void {
  localStorage.removeItem(`${LOCAL_PROJECTS_PREFIX}${userId}`);
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export class LocalProjectRepository implements ProjectRepository {
  async list(userId: string): Promise<ProjectRecord[]> {
    const items = readLocalProjects(userId);
    return items.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  }

  async get(userId: string, projectId: string): Promise<ProjectRecord | null> {
    const items = readLocalProjects(userId);
    return items.find((p) => p.id === projectId) ?? null;
  }

  async create(userId: string, title = 'Untitled project'): Promise<ProjectRecord> {
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      id: makeUuid(),
      user_id: userId,
      title: title.trim() || 'Untitled project',
      script: createDefaultScript(),
      settings: createDefaultSettings(),
      timeline: createDefaultTimeline(),
      thumbnail_path: null,
      schema_version: SCHEMA_VERSION,
      created_at: now,
      updated_at: now,
    };
    const items = readLocalProjects(userId);
    writeLocalProjects(userId, [record, ...items]);
    return record;
  }

  async restore(project: ProjectRecord): Promise<ProjectRecord> {
    const items = readLocalProjects(project.user_id);
    const exists = items.some((p) => p.id === project.id);
    const next = exists
      ? items.map((p) => (p.id === project.id ? project : p))
      : [project, ...items];
    writeLocalProjects(project.user_id, next);
    return project;
  }

  async duplicate(userId: string, projectId: string): Promise<ProjectRecord> {
    const items = readLocalProjects(userId);
    const source = items.find((p) => p.id === projectId);
    if (!source) {
      throw new Error('Project not found.');
    }
    const now = new Date().toISOString();
    const copy: ProjectRecord = {
      ...structuredClone(source),
      id: makeUuid(),
      title: `${source.title} (copy)`,
      created_at: now,
      updated_at: now,
    };
    writeLocalProjects(userId, [copy, ...items]);
    return copy;
  }

  async rename(userId: string, projectId: string, title: string): Promise<ProjectRecord> {
    const items = readLocalProjects(userId);
    const index = items.findIndex((p) => p.id === projectId);
    if (index === -1) {
      throw new Error('Project not found.');
    }
    const updated: ProjectRecord = {
      ...items[index],
      title: title.trim() || 'Untitled project',
      updated_at: new Date().toISOString(),
    };
    items[index] = updated;
    writeLocalProjects(userId, items);
    return updated;
  }

  async save(userId: string, input: SaveProjectInput): Promise<ProjectRecord> {
    const items = readLocalProjects(userId);
    const index = items.findIndex((p) => p.id === input.id);
    if (index === -1) {
      throw new Error('Project not found.');
    }
    const current = items[index];
    if (!input.force && current.updated_at !== input.expectedUpdatedAt) {
      throw new ProjectConflictError(current);
    }
    // Guarantee strictly advancing timestamp even for rapid successive saves within the same ms
    const prevMs = Date.parse(current.updated_at);
    const nextMs = Math.max(Date.now(), Number.isFinite(prevMs) ? prevMs + 1 : Date.now());
    const updated: ProjectRecord = {
      ...current,
      title: input.title.trim() || 'Untitled project',
      script: input.script,
      settings: input.settings,
      timeline: input.timeline,
      schema_version: SCHEMA_VERSION,
      updated_at: new Date(nextMs).toISOString(),
    };
    items[index] = updated;
    writeLocalProjects(userId, items);
    return updated;
  }

  async remove(userId: string, projectId: string): Promise<void> {
    const items = readLocalProjects(userId);
    writeLocalProjects(
      userId,
      items.filter((p) => p.id !== projectId)
    );
  }
}

export class SupabaseProjectRepository implements ProjectRepository {
  private get client() {
    if (!supabase) {
      throw new Error('Supabase is not configured.');
    }
    return supabase;
  }

  async list(userId: string): Promise<ProjectRecord[]> {
    const { data, error } = await this.client
      .from('projects')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) throw new Error(error.message);
    return (data ?? []).map((row) =>
      normalizeProjectRecord(row as Partial<ProjectRecord> & { id: string; user_id: string })
    );
  }

  async get(userId: string, projectId: string): Promise<ProjectRecord | null> {
    const { data, error } = await this.client
      .from('projects')
      .select('*')
      .eq('id', projectId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;
    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async create(userId: string, title = 'Untitled project'): Promise<ProjectRecord> {
    const { data, error } = await this.client
      .from('projects')
      .insert({
        user_id: userId,
        title: title.trim() || 'Untitled project',
        script: createDefaultScript(),
        settings: createDefaultSettings(),
        timeline: createDefaultTimeline(),
        schema_version: SCHEMA_VERSION,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async restore(project: ProjectRecord): Promise<ProjectRecord> {
    const { data, error } = await this.client
      .from('projects')
      .upsert({
        id: project.id,
        user_id: project.user_id,
        title: project.title,
        script: project.script,
        settings: project.settings,
        timeline: project.timeline,
        thumbnail_path: project.thumbnail_path,
        schema_version: project.schema_version,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async duplicate(userId: string, projectId: string): Promise<ProjectRecord> {
    const source = await this.get(userId, projectId);
    if (!source) {
      throw new Error('Project not found.');
    }
    const { data, error } = await this.client
      .from('projects')
      .insert({
        user_id: userId,
        title: `${source.title} (copy)`,
        script: source.script,
        settings: source.settings,
        timeline: source.timeline,
        thumbnail_path: source.thumbnail_path,
        schema_version: source.schema_version,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async rename(userId: string, projectId: string, title: string): Promise<ProjectRecord> {
    const { data, error } = await this.client
      .from('projects')
      .update({ title: title.trim() || 'Untitled project' })
      .eq('id', projectId)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async save(userId: string, input: SaveProjectInput): Promise<ProjectRecord> {
    if (input.force) {
      const { data, error } = await this.client
        .from('projects')
        .update({
          title: input.title.trim() || 'Untitled project',
          script: input.script,
          settings: input.settings,
          timeline: input.timeline,
          schema_version: SCHEMA_VERSION,
        })
        .eq('id', input.id)
        .eq('user_id', userId)
        .select('*')
        .single();

      if (error) throw new Error(error.message);
      return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
    }

    // Optimistic concurrency check: only update if updated_at still matches what this tab loaded
    const { data, error } = await this.client
      .from('projects')
      .update({
        title: input.title.trim() || 'Untitled project',
        script: input.script,
        settings: input.settings,
        timeline: input.timeline,
        schema_version: SCHEMA_VERSION,
      })
      .eq('id', input.id)
      .eq('user_id', userId)
      .eq('updated_at', input.expectedUpdatedAt)
      .select('*')
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) {
      const latest = await this.get(userId, input.id);
      if (!latest) {
        throw new Error('This project no longer exists.');
      }
      throw new ProjectConflictError(latest);
    }

    return normalizeProjectRecord(data as Partial<ProjectRecord> & { id: string; user_id: string });
  }

  async remove(userId: string, projectId: string): Promise<void> {
    const { error } = await this.client
      .from('projects')
      .delete()
      .eq('id', projectId)
      .eq('user_id', userId);

    if (error) throw new Error(error.message);
  }
}

export const localRepository = new LocalProjectRepository();
export const supabaseRepository = new SupabaseProjectRepository();

export function getRepository(mode: 'supabase' | 'local'): ProjectRepository {
  return mode === 'supabase' ? supabaseRepository : localRepository;
}
