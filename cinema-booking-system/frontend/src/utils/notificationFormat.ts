import type { TFunction } from 'i18next';

const MACHINE_CODE_REGEX = /^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/;
const ALL_CAPS_CODE_REGEX = /^[A-Z0-9]{3,}$/;

interface ReasonMapping {
  key: string;
  defaultValue: string;
}

const REASON_MAPPINGS: Record<string, ReasonMapping> = {
  PENDING_ORDER_TIMEOUT: {
    key: 'notifications.reasons.pendingOrderTimeout',
    defaultValue: "We didn't receive payment in time, so your reservation expired and the held seats were released.",
  },
  PENDING_TIMEOUT: {
    key: 'notifications.reasons.pendingOrderTimeout',
    defaultValue: "We didn't receive payment in time, so your reservation expired and the held seats were released.",
  },
  'PENDING PAYMENT TIMED OUT (35 MINUTES)': {
    key: 'notifications.reasons.pendingOrderTimeout',
    defaultValue: "We didn't receive payment in time, so your reservation expired and the held seats were released.",
  },
  "WE DIDN'T RECEIVE PAYMENT IN TIME, SO YOUR RESERVATION EXPIRED AND THE HELD SEATS WERE RELEASED.": {
    key: 'notifications.reasons.pendingOrderTimeout',
    defaultValue: "We didn't receive payment in time, so your reservation expired and the held seats were released.",
  },
  'PAYMENT INITIATION TIMED OUT (10 MINUTES)': {
    key: 'notifications.reasons.paymentInitiationTimeout',
    defaultValue: "Payment wasn't started within 10 minutes, so your reservation expired and the held seats were released.",
  },
  "PAYMENT WASN'T STARTED WITHIN 10 MINUTES, SO YOUR RESERVATION EXPIRED AND THE HELD SEATS WERE RELEASED.": {
    key: 'notifications.reasons.paymentInitiationTimeout',
    defaultValue: "Payment wasn't started within 10 minutes, so your reservation expired and the held seats were released.",
  },
  'YOUR SEAT RESERVATION SESSION HAS EXPIRED. THE HELD SEATS HAVE BEEN RELEASED.': {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  ORDER_CANCELLED: {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  BOOKING_CANCELLED: {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  PAYMENT_EXPIRED: {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  EXPIRED: {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  'YOUR SEAT RESERVATION EXPIRED BEFORE PAYMENT WAS COMPLETED, AND THE HELD SEATS WERE RELEASED.': {
    key: 'notifications.reasons.sessionExpired',
    defaultValue: 'Your seat reservation session has expired. The held seats have been released.',
  },
  SEATS_CHANGED: {
    key: 'notifications.reasons.seatsChanged',
    defaultValue: 'This reservation was cancelled because you selected different seats.',
  },
  'THIS RESERVATION WAS CANCELLED BECAUSE YOU SELECTED DIFFERENT SEATS.': {
    key: 'notifications.reasons.seatsChanged',
    defaultValue: 'This reservation was cancelled because you selected different seats.',
  },
  SEATS_UNAVAILABLE_AFTER_PAYMENT: {
    key: 'notifications.reasons.seatsUnavailableAfterPayment',
    defaultValue:
      'Your payment was received, but the seats were taken after your hold timed out. A full refund is being returned to your original payment method.',
  },
  'YOUR PAYMENT WAS RECEIVED, BUT THE SEATS WERE TAKEN AFTER YOUR HOLD TIMED OUT. A FULL REFUND IS BEING RETURNED TO YOUR ORIGINAL PAYMENT METHOD.':
    {
      key: 'notifications.reasons.seatsUnavailableAfterPayment',
      defaultValue:
        'Your payment was received, but the seats were taken after your hold timed out. A full refund is being returned to your original payment method.',
    },
  SHOWTIME_ENDED_AFTER_PAYMENT: {
    key: 'notifications.reasons.showtimeEndedAfterPayment',
    defaultValue:
      'Your payment was received after the showtime had already ended. A full refund is being returned to your original payment method.',
  },
  'YOUR PAYMENT WAS RECEIVED AFTER THE SHOWTIME HAD ALREADY ENDED. A FULL REFUND IS BEING RETURNED TO YOUR ORIGINAL PAYMENT METHOD.':
    {
      key: 'notifications.reasons.showtimeEndedAfterPayment',
      defaultValue:
        'Your payment was received after the showtime had already ended. A full refund is being returned to your original payment method.',
    },
  SHOWTIME_CANCELLED_AFTER_PAYMENT: {
    key: 'notifications.reasons.showtimeCancelledAfterPayment',
    defaultValue:
      'Your payment was received, but this showtime was cancelled. A full refund is being returned to your original payment method.',
  },
  'YOUR PAYMENT WAS RECEIVED, BUT THIS SHOWTIME WAS CANCELLED. A FULL REFUND IS BEING RETURNED TO YOUR ORIGINAL PAYMENT METHOD.':
    {
      key: 'notifications.reasons.showtimeCancelledAfterPayment',
      defaultValue:
        'Your payment was received, but this showtime was cancelled. A full refund is being returned to your original payment method.',
    },
  'YOUR SEAT RESERVATION WAS CANCELLED AND ANY HELD SEATS HAVE BEEN RELEASED.': {
    key: 'notifications.reasons.genericCancelled',
    defaultValue: 'Your seat reservation was cancelled and any held seats have been released.',
  },
  INSUFFICIENT_FUNDS: {
    key: 'notifications.reasons.insufficientFunds',
    defaultValue: 'Your card has insufficient funds. Please try another payment method.',
  },
  'YOUR CARD HAS INSUFFICIENT FUNDS. PLEASE TRY ANOTHER PAYMENT METHOD.': {
    key: 'notifications.reasons.insufficientFunds',
    defaultValue: 'Your card has insufficient funds. Please try another payment method.',
  },
  CARD_DECLINED: {
    key: 'notifications.reasons.cardDeclined',
    defaultValue: 'Your card was declined by the bank. Please try another card or payment method.',
  },
  'YOUR CARD WAS DECLINED BY THE BANK. PLEASE TRY ANOTHER CARD OR PAYMENT METHOD.': {
    key: 'notifications.reasons.cardDeclined',
    defaultValue: 'Your card was declined by the bank. Please try another card or payment method.',
  },
  EXPIRED_CARD: {
    key: 'notifications.reasons.expiredCard',
    defaultValue: 'Your card has expired. Please use a different card or payment method.',
  },
  'YOUR CARD HAS EXPIRED. PLEASE USE A DIFFERENT CARD OR PAYMENT METHOD.': {
    key: 'notifications.reasons.expiredCard',
    defaultValue: 'Your card has expired. Please use a different card or payment method.',
  },
  INCORRECT_CVC: {
    key: 'notifications.reasons.incorrectCvc',
    defaultValue: 'The card security code (CVC) was incorrect. Please check your card details and try again.',
  },
  'THE CARD SECURITY CODE (CVC) WAS INCORRECT. PLEASE CHECK YOUR CARD DETAILS AND TRY AGAIN.': {
    key: 'notifications.reasons.incorrectCvc',
    defaultValue: 'The card security code (CVC) was incorrect. Please check your card details and try again.',
  },
  PROCESSING_ERROR: {
    key: 'notifications.reasons.processingError',
    defaultValue: 'A temporary error occurred while processing your payment. Please try again.',
  },
  'A TEMPORARY ERROR OCCURRED WHILE PROCESSING YOUR PAYMENT. PLEASE TRY AGAIN.': {
    key: 'notifications.reasons.processingError',
    defaultValue: 'A temporary error occurred while processing your payment. Please try again.',
  },
  'UNKNOWN FAILURE': {
    key: 'notifications.reasons.genericPaymentFailed',
    defaultValue: 'Payment could not be processed. Please try again or choose another payment method.',
  },
  'PAYMENT COULD NOT BE PROCESSED. YOUR CARD WAS DECLINED OR TRANSACTION TIMED OUT.': {
    key: 'notifications.reasons.genericPaymentFailed',
    defaultValue: 'Payment could not be processed. Please try again or choose another payment method.',
  },
  'PAYMENT COULD NOT BE PROCESSED. PLEASE TRY AGAIN OR CHOOSE ANOTHER PAYMENT METHOD.': {
    key: 'notifications.reasons.genericPaymentFailed',
    defaultValue: 'Payment could not be processed. Please try again or choose another payment method.',
  },
};

function isRawMachineCode(value: string): boolean {
  return MACHINE_CODE_REGEX.test(value) || ALL_CAPS_CODE_REGEX.test(value);
}

export function formatNotificationTitle(title: string, t: TFunction): string {
  if (!title) return title;

  const cancelledMatch = title.match(/^Reservation Cancelled for Order #(\d+)$/i);
  if (cancelledMatch) {
    return t('notifications.titles.reservationCancelledForOrder', 'Reservation Cancelled for Order #{{orderId}}', {
      orderId: cancelledMatch[1],
    });
  }

  const refundedCompMatch = title.match(/^Payment Refunded for Order #(\d+)$/i);
  if (refundedCompMatch) {
    return t('notifications.titles.paymentRefundedForOrder', 'Payment Refunded for Order #{{orderId}}', {
      orderId: refundedCompMatch[1],
    });
  }

  const paymentFailedMatch = title.match(/^Payment Failed for Order #(\d+)$/i);
  if (paymentFailedMatch) {
    return t('notifications.titles.paymentFailedForOrder', 'Payment Failed for Order #{{orderId}}', {
      orderId: paymentFailedMatch[1],
    });
  }

  const orderRefundedMatch = title.match(/^Order #(\d+) Refunded$/i);
  if (orderRefundedMatch) {
    return t('notifications.titles.orderRefundedTitle', 'Order #{{orderId}} Refunded', {
      orderId: orderRefundedMatch[1],
    });
  }

  return title;
}

export function formatNotificationBody(
  body: string,
  t: TFunction,
  metadata?: Record<string, unknown>,
  type?: string
): string {
  const reasonCode = typeof metadata?.reasonCode === 'string' ? metadata.reasonCode.trim() : '';
  const trimmedBody = (body || '').trim();

  if (reasonCode) {
    const codeMatch = REASON_MAPPINGS[reasonCode.toUpperCase()];
    if (codeMatch) {
      return t(codeMatch.key, codeMatch.defaultValue);
    }
  }

  if (trimmedBody) {
    const bodyMatch = REASON_MAPPINGS[trimmedBody.toUpperCase()];
    if (bodyMatch) {
      return t(bodyMatch.key, bodyMatch.defaultValue);
    }

    if (isRawMachineCode(trimmedBody)) {
      return type === 'PAYMENT_FAILED'
        ? t(
            'notifications.reasons.genericPaymentFailed',
            'Payment could not be processed. Please try again or choose another payment method.'
          )
        : t(
            'notifications.reasons.genericCancelled',
            'Your seat reservation was cancelled and any held seats have been released.'
          );
    }
  }

  return body;
}
