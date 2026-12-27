/** One Tabler icon per Admin area, shared by Admin's navigation and its overview. */
import {
	IconBook2,
	IconCode,
	IconCpu,
	IconFileText,
	IconFolders,
	IconKey,
	IconList,
	IconPlugConnected,
	IconUsersGroup
} from '@tabler/icons-svelte';
import type { AdminAreaId } from '../nav';

export const ADMIN_AREA_ICONS: Record<AdminAreaId, typeof IconList> = {
	matters: IconFolders,
	'audit-log': IconList,
	models: IconCpu,
	'provider-keys': IconKey,
	'research-sources': IconBook2,
	'word-addin': IconFileText,
	'intake-bridges': IconPlugConnected,
	'community-skills': IconUsersGroup,
	developer: IconCode
};
