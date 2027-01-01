import 'package:worksphere_app/core/auth/session_manager.dart';
import 'package:worksphere_app/features/itinerary/domain/itinerary_stop.dart';

class MemoryStore implements SecureCredentialStore {
  final values = <String, String>{};

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;

  @override
  Future<void> delete(String key) async => values.remove(key);
}

ItineraryStop stop(
  String id, {
  int start = 9 * 60,
  double? latitude,
  double? longitude,
  String? bookingId,
  String? status,
}) {
  return ItineraryStop(
    id: id,
    venueName: 'Venue $id',
    category: StopCategory.desk,
    startMinutes: start,
    endMinutes: start + 60,
    latitude: latitude,
    longitude: longitude,
    bookingId: bookingId,
    bookingStatus: status,
  );
}
