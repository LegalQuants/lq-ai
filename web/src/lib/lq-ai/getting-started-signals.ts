/**
 * Getting-started checklist signal helpers: whether each step is done.
 *
 * The password step is read from the signed-in user, and the saved-skill step
 * from the backend. The skill, Enhance and knowledge steps are remembered in
 * this browser, with one flag per account, by the `mark…` functions.
 */
import { userSkillsApi } from './api';
import type { User } from './types';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function setFlag(key: string): void {
  try {
    localStorage.setItem(key, 'true');
  } catch {
    // A blocked browser store must not interrupt what the person was doing.
  }
}

/** Item 1: user has logged in and does NOT need a password change. */
export function isPasswordRotated(user: User | null): boolean {
  if (!user) return false;
  return user.must_change_password === false;
}

/** What the server says an answer used. */
export interface AnswerUse {
  applied_skills?: string[];
  applied_file_ids?: string[];
}

function skillKey(userId: string): string {
  return `lq-ai:onboarded:skill-applied:${userId}`;
}

/** Item 2: user has run a skill on a document. */
export function hasRunSkill(userId: string | undefined): boolean {
  return !!userId && readFlag(skillKey(userId));
}

/** Call when an answer has finished. It counts if it used a skill and a document. */
export function markSkillRun(userId: string | undefined, answer: AnswerUse): void {
  if (!userId || !answer.applied_skills?.length || !answer.applied_file_ids?.length) return;
  setFlag(skillKey(userId));
}

function enhanceKey(userId: string): string {
  return `lq-ai:onboarded:enhance:${userId}`;
}

/** Item 3: user has tried Enhance Prompt. */
export function hasTriedEnhance(userId: string | undefined): boolean {
  return !!userId && readFlag(enhanceKey(userId));
}

export function markEnhanceTried(userId: string | undefined): void {
  if (userId) setFlag(enhanceKey(userId));
}

function knowledgeKey(userId: string): string {
  return `lq-ai:onboarded:knowledge:${userId}`;
}

/** Item 4: user has attached a knowledge base to a matter. */
export function hasAttachedKnowledge(userId: string | undefined): boolean {
  return !!userId && readFlag(knowledgeKey(userId));
}

/** Call when the server has accepted the attachment. */
export function markKnowledgeAttached(userId: string | undefined): void {
  if (userId) setFlag(knowledgeKey(userId));
}

/**
 * Item 5: user has saved at least one prompt as a skill.
 * Real backend call: userSkillsApi.listUserSkills('user').
 */
export async function hasSavedSkill(): Promise<boolean> {
  try {
    const skills = await userSkillsApi.listUserSkills('user');
    return skills.length > 0;
  } catch {
    return false;
  }
}
