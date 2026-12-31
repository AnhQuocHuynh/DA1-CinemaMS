import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { formatNotificationBody, formatNotificationTitle } from '../../utils/notificationFormat';

const mockT = ((key: string, defaultOrOpts?: string | Record<string, unknown>, opts?: Record<string, unknown>) => {
  let template = typeof defaultOrOpts === 'string' ? defaultOrOpts : key;
  const vars = typeof defaultOrOpts === 'object' ? defaultOrOpts : opts;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`{{${k}}}`, 'g'), String(v));
    }
  }
  return template;
}) as unknown as TFunction;

describe('notificationFormat', () => {
  it('formats PENDING_ORDER_TIMEOUT into user-friendly copy', () => {
    const result = formatNotificationBody('PENDING_ORDER_TIMEOUT', mockT, undefined, 'BOOKING_CANCELLED');
    expect(result).not.toContain('PENDING_ORDER_TIMEOUT');
    expect(result).toContain("didn't receive payment in time");
  });

  it('formats SEATS_CHANGED into user-friendly copy', () => {
    const result = formatNotificationBody('SEATS_CHANGED', mockT, undefined, 'BOOKING_CANCELLED');
    expect(result).not.toContain('SEATS_CHANGED');
    expect(result).toContain('selected different seats');
  });

  it('formats post-payment compensation codes and reasonCode metadata', () => {
    expect(formatNotificationBody('SHOWTIME_ENDED_AFTER_PAYMENT', mockT)).toContain('showtime had already ended');
    expect(formatNotificationBody('SHOWTIME_CANCELLED_AFTER_PAYMENT', mockT)).toContain('showtime was cancelled');
    expect(
      formatNotificationBody(
        'Your payment was received, but the seats were taken after your hold timed out. A full refund is being returned to your original payment method.',
        mockT,
        { reasonCode: 'SEATS_UNAVAILABLE_AFTER_PAYMENT' },
        'BOOKING_CANCELLED'
      )
    ).toContain('seats were taken');
  });

  it('formats gateway payment failure codes and unknown snake_case codes', () => {
    expect(formatNotificationBody('insufficient_funds', mockT, undefined, 'PAYMENT_FAILED')).toContain(
      'insufficient funds'
    );
    expect(formatNotificationBody('card_declined', mockT, undefined, 'PAYMENT_FAILED')).toContain('declined');
    expect(formatNotificationBody('GATEWAY_INTERNAL_ERROR', mockT, undefined, 'PAYMENT_FAILED')).toContain(
      'Payment could not be processed'
    );
    expect(formatNotificationBody('CUSTOM_TIMEOUT_CODE', mockT, undefined, 'BOOKING_CANCELLED')).toContain(
      'held seats have been released'
    );
  });

  it('preserves custom human-readable messages', () => {
    const msg = 'Your review (rating: 5/5) has been published.';
    expect(formatNotificationBody(msg, mockT)).toBe(msg);
  });

  it('translates known order titles while preserving order numbers', () => {
    expect(formatNotificationTitle('Reservation Cancelled for Order #29', mockT)).toBe(
      'Reservation Cancelled for Order #29'
    );
    expect(formatNotificationTitle('Payment Refunded for Order #42', mockT)).toBe(
      'Payment Refunded for Order #42'
    );
    expect(formatNotificationTitle('Review Published', mockT)).toBe('Review Published');
  });
});
