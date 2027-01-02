import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/core/auth/session_manager.dart';

class BookingReservationApiException implements Exception {
  const BookingReservationApiException({
    required this.statusCode,
    required this.isTransient,
    this.serverDetails = const {},
  });

  final int statusCode;
  final bool isTransient;
  final Map<String, dynamic> serverDetails;

  @override
  String toString() => 'Reservation request failed (HTTP $statusCode).';
}

class BookingSyncDeferredException implements Exception {
  const BookingSyncDeferredException();
}

/// Thrown when a booking reservation payload fails client-side validation.
///
/// Extends [ArgumentError] for API callers while allowing [BookingSyncWorker]
/// to classify invalid payloads as permanent (non-retryable) failures.
class BookingValidationException extends ArgumentError implements Exception {
  BookingValidationException.value(
    dynamic value,
    String name,
    String message,
  ) : super.value(value, name, message);
}

abstract interface class BookingReservationApi {
  Future<void> createReservation({
    required Map<String, dynamic> payload,
    required String idempotencyKey,
  });
}

class HttpBookingReservationApi implements BookingReservationApi {
  HttpBookingReservationApi({
    required this.baseUri,
    required http.Client client,
    this.unlockGuard,
    this.sessionManager,
    this.deferWithoutBiometricUnlock = false,
  }) : _client = client;

  final Uri baseUri;
  final http.Client _client;
  final BiometricUnlockGuard? unlockGuard;
  final SecureSessionManager? sessionManager;
  final bool deferWithoutBiometricUnlock;

  @override
  Future<void> createReservation({
    required Map<String, dynamic> payload,
    required String idempotencyKey,
  }) async {
    _validateReservationPayload(payload);
    if (deferWithoutBiometricUnlock && unlockGuard == null) {
      throw const BookingSyncDeferredException();
    }
    await unlockGuard?.requireUnlock();
    final token = await sessionManager?.getAccessToken();
    final response = await _client.post(
      baseUri.replace(path: '/api/bookings'),
      headers: <String, String>{
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
        if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
      },
      body: jsonEncode(payload),
    );

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final statusCode = response.statusCode;
      final decodedBody = _decodeResponseBody(response.body);
      final transient = statusCode == 408 ||
          statusCode == 425 ||
          statusCode == 429 ||
          statusCode >= 500;
      throw BookingReservationApiException(
        statusCode: statusCode,
        isTransient: transient,
        serverDetails: decodedBody,
      );
    }
  }

  void _validateReservationPayload(Map<String, dynamic> payload) {
    final venueId = payload['venueId'];
    if (venueId is! String || venueId.trim().isEmpty) {
      throw BookingValidationException.value(
        venueId,
        'venueId',
        'Venue ID must be a non-empty string.',
      );
    }

    if (payload.containsKey('amount')) {
      final amount = payload['amount'];
      if (amount is! num || !amount.isFinite) {
        throw BookingValidationException.value(
          amount,
          'amount',
          'Booking amount must be a finite number.',
        );
      }
      if (amount < 0) {
        throw BookingValidationException.value(
          amount,
          'amount',
          'Booking amount must be non-negative.',
        );
      }
    }
  }

  Map<String, dynamic> _decodeResponseBody(String body) {
    if (body.trim().isEmpty) {
      return const <String, dynamic>{};
    }

    try {
      final decoded = jsonDecode(body);
      return decoded is Map<String, dynamic>
          ? Map<String, dynamic>.unmodifiable(decoded)
          : const <String, dynamic>{};
    } on FormatException {
      return const <String, dynamic>{};
    }
  }
}
