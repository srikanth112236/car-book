import { api } from '@/lib/api-client';

export interface PreferenceChannelDef {
  key: string;
  preferenceKey: string;
  label: string;
}

export interface PreferenceEventDef {
  key: string;
  title: string;
  priority: string;
  protected: boolean;
  defaultChannels: string[];
}

export interface PreferenceCategoryDef {
  key: string;
  label: string;
  events: PreferenceEventDef[];
}

export interface NotificationPreferenceCatalog {
  channels: PreferenceChannelDef[];
  categories: PreferenceCategoryDef[];
  protectedEvents: string[];
  defaults: Record<string, any>;
}

export interface NotificationPreferencesResponse {
  preferences: Record<string, any>;
  catalog: NotificationPreferenceCatalog;
}

export const notificationPreferencesApi = {
  getStaff: () => api<NotificationPreferencesResponse>('/notification-preferences'),
  updateStaff: (preferences: Record<string, any>) =>
    api<NotificationPreferencesResponse>('/notification-preferences', {
      method: 'PATCH',
      body: { preferences },
    }),
};
