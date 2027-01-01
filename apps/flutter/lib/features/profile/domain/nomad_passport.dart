class CountryStamp {
  const CountryStamp({
    required this.countryCode,
    required this.countryName,
    required this.earnedAt,
    this.city,
  });

  final String countryCode;
  final String countryName;
  final DateTime earnedAt;
  final String? city;
}

class StreakCredential {
  const StreakCredential({
    required this.id,
    required this.title,
    required this.days,
    this.isActive = false,
  });

  final String id;
  final String title;
  final int days;
  final bool isActive;
}

class AchievementBadge {
  const AchievementBadge({
    required this.id,
    required this.name,
    required this.description,
    this.earned = true,
    this.iconLabel,
  });

  final String id;
  final String name;
  final String description;
  final bool earned;
  final String? iconLabel;
}
