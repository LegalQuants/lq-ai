/**
 * Unit tests for the getting-started signal helpers.
 *
 * Covers the 5 detection-signal functions: isPasswordRotated (synchronous,
 * reads user object), hasRunSkill / hasTriedEnhance / hasAttachedKnowledge
 * (synchronous, read localStorage), and hasSavedSkill (async, calls
 * userSkillsApi.listUserSkills).
 *
 * localStorage is mocked via vi.stubGlobal per the pattern in preferences.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPasswordRotated,
  hasRunSkill,
  markSkillRun,
  hasTriedEnhance,
  markEnhanceTried,
  hasAttachedKnowledge,
  markKnowledgeAttached,
  hasSavedSkill
} from '../getting-started-signals';
import type { User } from '../types';

// ---- localStorage mock ----

let mockStorage: Record<string, string> = {};

const localStorageMock = {
  getItem: (key: string) => mockStorage[key] ?? null,
  setItem: (key: string, val: string) => { mockStorage[key] = val; },
  removeItem: (key: string) => { delete mockStorage[key]; },
  clear: () => { mockStorage = {}; }
};

beforeEach(() => {
  mockStorage = {};
  vi.stubGlobal('localStorage', localStorageMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---- minimal User fixture ----

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    email: 'test@example.com',
    is_admin: false,
    mfa_enabled: false,
    must_change_password: false,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

// ---- isPasswordRotated ----

describe('isPasswordRotated', () => {
  it('returns true when must_change_password is false', () => {
    expect(isPasswordRotated(makeUser({ must_change_password: false }))).toBe(true);
  });

  it('returns false when must_change_password is true', () => {
    expect(isPasswordRotated(makeUser({ must_change_password: true }))).toBe(false);
  });

  it('returns false when user is null', () => {
    expect(isPasswordRotated(null)).toBe(false);
  });
});

// ---- hasRunSkill ----

describe('hasRunSkill', () => {
  const answer = { applied_skills: ['nda-review'], applied_file_ids: ['f1'] };

  it('returns false when flag is absent', () => {
    expect(hasRunSkill('first')).toBe(false);
  });

  it('ignores the old shared flag and isolates accounts', () => {
    localStorageMock.setItem('lq-ai:onboarded:skill-applied', 'true');
    expect(hasRunSkill('first')).toBe(false);
    markSkillRun('first', answer);
    expect(hasRunSkill('first')).toBe(true);
    expect(hasRunSkill('second')).toBe(false);
    expect(hasRunSkill(undefined)).toBe(false);
  });

  it('returns false when flag is "false"', () => {
    localStorageMock.setItem('lq-ai:onboarded:skill-applied:first', 'false');
    expect(hasRunSkill('first')).toBe(false);
  });

  it('stores nothing without an account, a skill or a document', () => {
    markSkillRun(undefined, answer);
    markSkillRun('first', { applied_skills: ['nda-review'] });
    markSkillRun('first', { applied_file_ids: ['f1'] });
    expect(mockStorage).toEqual({});
  });
});

// ---- hasTriedEnhance ----

describe('hasTriedEnhance', () => {
  it('ignores legacy unowned completion and isolates accounts', () => {
    localStorageMock.setItem('lq-ai:onboarded:enhance', 'true');
    expect(hasTriedEnhance('first')).toBe(false);
    markEnhanceTried('first');
    expect(hasTriedEnhance('first')).toBe(true);
    expect(hasTriedEnhance('second')).toBe(false);
    expect(hasTriedEnhance(undefined)).toBe(false);
  });

  it('continues when storage access is denied', () => {
    const denied = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    markEnhanceTried('first');
    markKnowledgeAttached('first');
    markSkillRun('first', { applied_skills: ['nda-review'], applied_file_ids: ['f1'] });
    expect(hasTriedEnhance('first')).toBe(false);
    expect(hasAttachedKnowledge('first')).toBe(false);
    expect(hasRunSkill('first')).toBe(false);
  });
});

// ---- hasAttachedKnowledge ----

describe('hasAttachedKnowledge', () => {
  it('returns false when flag is absent', () => {
    expect(hasAttachedKnowledge('first')).toBe(false);
  });

  it('ignores the old shared flag and isolates accounts', () => {
    localStorageMock.setItem('lq-ai:onboarded:knowledge', 'true');
    expect(hasAttachedKnowledge('first')).toBe(false);
    markKnowledgeAttached(undefined);
    markKnowledgeAttached('first');
    expect(hasAttachedKnowledge('first')).toBe(true);
    expect(hasAttachedKnowledge('second')).toBe(false);
    expect(hasAttachedKnowledge(undefined)).toBe(false);
  });
});

// ---- hasSavedSkill ----
// hasSavedSkill wraps userSkillsApi.listUserSkills; tested via the exported
// function directly with a mock injected through the api module spy.

import * as api from '../api';

describe('hasSavedSkill', () => {
  it('returns true when listUserSkills returns at least one skill', async () => {
    vi.spyOn(api.userSkillsApi, 'listUserSkills').mockResolvedValueOnce(
      [{ id: 's1', slug: 'my-skill', scope: 'user', owner_user_id: 'u1', owner_team_id: null,
         display_name: 'My Skill', description: '', version: '1.0.0', tags: [],
         frontmatter_extra: {}, body: '', archived_at: null, slash_alias: null, forked_from: null,
         created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }]
    );
    expect(await hasSavedSkill()).toBe(true);
    vi.restoreAllMocks();
  });

  it('returns false when listUserSkills returns empty array', async () => {
    vi.spyOn(api.userSkillsApi, 'listUserSkills').mockResolvedValueOnce([]);
    expect(await hasSavedSkill()).toBe(false);
    vi.restoreAllMocks();
  });

  it('returns false when listUserSkills throws', async () => {
    vi.spyOn(api.userSkillsApi, 'listUserSkills').mockRejectedValueOnce(new Error('network'));
    expect(await hasSavedSkill()).toBe(false);
    vi.restoreAllMocks();
  });
});
