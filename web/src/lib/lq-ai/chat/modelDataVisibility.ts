/**
 * Whether the chat's "Model and data" section is on screen, as measured in the right sidebar by
 * `ChatDetailsPanel` (interface redesign P2.1b; ADR 0011). ChatPanel reads it to decide whether the
 * model button and the line under the box may leave out what the section says. It is false until
 * the first measurement, where there is no IntersectionObserver, and once the panel is gone.
 */
import { writable } from 'svelte/store';

export const modelDataVisible = writable(false);
