part of '../plugins_state.dart';

// ── Community market sources ─────────────────────────────────────────────────

/// Cache identity for a preset or a user-supplied index URL.
class CommunityMarketSourceId {
  const CommunityMarketSourceId._(this.cacheKey);
  final String cacheKey;
  static const dshMarketPro = CommunityMarketSourceId._('dsh-market-pro');
  static const dshfind = CommunityMarketSourceId._('dshfind');

  @override
  bool operator ==(Object other) =>
      other is CommunityMarketSourceId && cacheKey == other.cacheKey;
  @override
  int get hashCode => cacheKey.hashCode;
}

/// One community discovery source and its ordered fallback mirrors.
class CommunityMarketSource {
  const CommunityMarketSource({
    required this.id,
    required this.storageKey,
    required this.urls,
  });

  final CommunityMarketSourceId id;

  /// Selection persisted in SharedPreferences, including the custom URL.
  final String storageKey;

  /// Primary index URL followed by mirrors tried in order on failure.
  final List<Uri> urls;

  Uri get canonicalUrl => urls.first;

  CommunityMarketSource get alternate =>
      id == CommunityMarketSourceId.dshMarketPro ? dshfind : dshMarketPro;

  static final dshMarketPro = CommunityMarketSource(
    id: CommunityMarketSourceId.dshMarketPro,
    storageKey: 'dsh-market-pro',
    urls: [
      Uri.parse(dshMarketProIndexUrl),
      Uri.parse(
        'https://fastly.jsdelivr.net/gh/bruc3van/awesome-dsh-plugin-pro@main/data/dsh-market-index.json',
      ),
      Uri.parse(
        'https://cdn.jsdelivr.net/gh/bruc3van/awesome-dsh-plugin-pro@main/data/dsh-market-index.json',
      ),
      Uri.parse('https://bruc3van.com/dsh-plugins/index.json'),
    ],
  );

  static final dshfind = CommunityMarketSource(
    id: CommunityMarketSourceId.dshfind,
    storageKey: 'dshfind',
    urls: [Uri.parse(dshfindIndexUrl)],
  );

  static final List<CommunityMarketSource> presets = [dshMarketPro, dshfind];

  bool get isCustom =>
      id != CommunityMarketSourceId.dshMarketPro &&
      id != CommunityMarketSourceId.dshfind;

  factory CommunityMarketSource.custom(String text) {
    final url = Uri.tryParse(text.trim());
    if (url == null ||
        !{'https', 'http'}.contains(url.scheme) ||
        url.host.isEmpty ||
        url.userInfo.isNotEmpty ||
        url.hasFragment) {
      throw const FormatException('Invalid index URL');
    }
    return CommunityMarketSource(
      id: CommunityMarketSourceId._(
        'custom-' + sha256.convert(utf8.encode(url.toString())).toString(),
      ),
      storageKey: 'custom:' + url.toString(),
      urls: [url],
    );
  }

  static CommunityMarketSource? fromStorageKey(String? key) {
    if (key == 'dsh-market-pro') return dshMarketPro;
    if (key == 'dshfind') return dshfind;
    if (key == null || !key.startsWith('custom:')) return null;
    try {
      return CommunityMarketSource.custom(key.substring(7));
    } on FormatException {
      return null;
    }
  }
}

/// SharedPreferences key storing the user's chosen community discovery source.
const communityMarketSourceKey = 'market.community.source';

class CommunityMarketSourceController extends Notifier<CommunityMarketSource> {
  bool _selectedByUser = false;

  @override
  CommunityMarketSource build() {
    _selectedByUser = false;
    unawaited(_load());
    return CommunityMarketSource.dshMarketPro;
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = CommunityMarketSource.fromStorageKey(
        prefs.getString(communityMarketSourceKey),
      );
      if (saved != null &&
          ref.mounted &&
          !_selectedByUser &&
          state.id != saved.id) {
        state = saved;
      }
    } catch (_) {
      // No preferences backend: stay on the default source for this run.
    }
  }

  Future<void> select(CommunityMarketSource source) async {
    _selectedByUser = true;
    if (state.id != source.id) state = source;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(communityMarketSourceKey, source.storageKey);
    } catch (_) {
      // In-memory selection still takes effect when preferences aren't writable.
    }
  }
}

final communityMarketSourceProvider =
    NotifierProvider<CommunityMarketSourceController, CommunityMarketSource>(
      CommunityMarketSourceController.new,
    );
