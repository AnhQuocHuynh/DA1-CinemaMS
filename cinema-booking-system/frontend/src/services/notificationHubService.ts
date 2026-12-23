import * as signalR from '@microsoft/signalr';
import keycloak from '../lib/keycloak';
import { useAuthStore } from '../store/authStore';
import { useNotificationStore } from '../store/notificationStore';
import {
  BookingActivityPayload,
  PushNotificationPayload,
  ShowtimeSeatsUpdatedPayload,
} from '../types/notification';

class NotificationHubService {
  private connection: signalR.HubConnection | null = null;
  private isStarting = false;
  private showtimeSubscriptions = new Map<number, number>();

  public async startConnection(): Promise<void> {
    if (this.connection && this.connection.state === signalR.HubConnectionState.Connected) {
      return;
    }
    if (this.isStarting) {
      return;
    }

    const token = useAuthStore.getState().token || keycloak.token;
    if (!token) {
      return;
    }

    this.isStarting = true;

    // Use API Gateway hub URL
    const rawBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';
    // Remove trailing /api to reach /hubs/notifications via gateway
    const hubBaseUrl = rawBaseUrl.replace(/\/api\/?$/, '');
    const hubUrl = `${hubBaseUrl}/hubs/notifications`;

    try {
      this.connection = new signalR.HubConnectionBuilder()
        .withUrl(hubUrl, {
          accessTokenFactory: () => {
            const currentToken = useAuthStore.getState().token || keycloak.token || '';
            return currentToken;
          },
          skipNegotiation: false,
          transport: signalR.HttpTransportType.WebSockets | signalR.HttpTransportType.LongPolling,
        })
        .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
        .configureLogging(signalR.LogLevel.Warning)
        .build();

      this.connection.on('ReceiveNotification', (payload: PushNotificationPayload) => {
        // 1. Update notification store
        useNotificationStore.getState().addNotification(payload);

        // 2. Dispatch custom event for reactive page listeners
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('cinema-push-notification', { detail: payload })
          );
        }

        // 3. If tab is in background and desktop permissions are granted, show desktop notification
        if (
          typeof document !== 'undefined' &&
          document.hidden &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(payload.title, {
              body: payload.body,
              icon: '/favicon.ico',
              data: { actionUrl: payload.metadata?.actionUrl || '/' },
            });
          } catch (e) {
            console.error('Failed to trigger native notification:', e);
          }
        }
      });

      this.connection.on('ReceiveSeatStatusChanged', (payload: ShowtimeSeatsUpdatedPayload) => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('cinema-seat-status-changed', { detail: payload })
          );
        }
      });

      const dispatchBookingActivity = (payload: BookingActivityPayload) => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('cinema-booking-activity', { detail: payload })
          );
        }
      };

      this.connection.on('ReceiveSalesUpdate', dispatchBookingActivity);
      this.connection.on('ReceiveRefundUpdate', dispatchBookingActivity);
      this.connection.on('ReceiveBookingUpdate', dispatchBookingActivity);

      this.connection.onreconnecting(() => {
        useNotificationStore.getState().setIsConnected(false);
      });

      this.connection.onreconnected(() => {
        useNotificationStore.getState().setIsConnected(true);
        void this.rejoinShowtimeGroups();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('cinema-signalr-reconnected'));
        }
      });

      this.connection.onclose(() => {
        useNotificationStore.getState().setIsConnected(false);
      });

      await this.connection.start();
      useNotificationStore.getState().setIsConnected(true);
      await this.rejoinShowtimeGroups();
    } catch (err) {
      console.warn('[NotificationHubService] Failed to establish SignalR connection:', err);
      useNotificationStore.getState().setIsConnected(false);
    } finally {
      this.isStarting = false;
    }
  }

  public async subscribeShowtime(showtimeId: number): Promise<void> {
    if (!Number.isFinite(showtimeId) || showtimeId <= 0) {
      return;
    }
    const prevCount = this.showtimeSubscriptions.get(showtimeId) ?? 0;
    this.showtimeSubscriptions.set(showtimeId, prevCount + 1);

    if (
      prevCount === 0 &&
      this.connection?.state === signalR.HubConnectionState.Connected &&
      typeof this.connection.invoke === 'function'
    ) {
      try {
        await this.connection.invoke('JoinShowtimeGroup', showtimeId);
      } catch (err) {
        console.warn('[NotificationHubService] Failed to join showtime group:', err);
      }
    }
  }

  public async unsubscribeShowtime(showtimeId: number): Promise<void> {
    if (!Number.isFinite(showtimeId) || showtimeId <= 0) {
      return;
    }
    const prevCount = this.showtimeSubscriptions.get(showtimeId) ?? 0;
    if (prevCount <= 1) {
      this.showtimeSubscriptions.delete(showtimeId);
      if (
        this.connection?.state === signalR.HubConnectionState.Connected &&
        typeof this.connection.invoke === 'function'
      ) {
        try {
          await this.connection.invoke('LeaveShowtimeGroup', showtimeId);
        } catch (err) {
          console.warn('[NotificationHubService] Failed to leave showtime group:', err);
        }
      }
    } else {
      this.showtimeSubscriptions.set(showtimeId, prevCount - 1);
    }
  }

  private async rejoinShowtimeGroups(): Promise<void> {
    if (
      !this.connection ||
      this.connection.state !== signalR.HubConnectionState.Connected ||
      typeof this.connection.invoke !== 'function'
    ) {
      return;
    }

    for (const showtimeId of this.showtimeSubscriptions.keys()) {
      try {
        await this.connection.invoke('JoinShowtimeGroup', showtimeId);
      } catch (err) {
        console.warn(`[NotificationHubService] Failed to rejoin showtime:${showtimeId}:`, err);
      }
    }
  }

  public async stopConnection(): Promise<void> {
    this.showtimeSubscriptions.clear();
    if (this.connection) {
      try {
        await this.connection.stop();
      } catch (err) {
        console.warn('[NotificationHubService] Error stopping connection:', err);
      } finally {
        this.connection = null;
        useNotificationStore.getState().setIsConnected(false);
      }
    }
  }
}

export const notificationHubService = new NotificationHubService();
