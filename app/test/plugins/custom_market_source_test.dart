import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/state/plugins_state.dart';
import 'package:dsh_app/ui/plugins/plugins_screen.dart';
import 'package:dsh_client/dsh_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../chat/support/harness.dart';
import 'support/fake_plugin_host.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test(
    'custom source is validated, persisted and restored after restart',
    () async {
      final source = CommunityMarketSource.custom(
        ' https://plugins.example/index.json?channel=stable ',
      );
      expect(
        source.canonicalUrl.toString(),
        'https://plugins.example/index.json?channel=stable',
      );
      expect(source.urls, [source.canonicalUrl]);
      final first = ProviderContainer();
      addTearDown(first.dispose);
      await first.read(communityMarketSourceProvider.notifier).select(source);
      final second = ProviderContainer();
      addTearDown(second.dispose);
      second.read(communityMarketSourceProvider);
      await pumpEventQueue();
      expect(second.read(communityMarketSourceProvider).id, source.id);
      expect(
        second.read(communityMarketSourceProvider).canonicalUrl,
        source.canonicalUrl,
      );
      for (final url in [
        '',
        'plugins.example/index.json',
        'file:///tmp/index.json',
        'https://user:password@plugins.example/index.json',
        'https://plugins.example/index.json#fragment',
      ]) {
        expect(() => CommunityMarketSource.custom(url), throwsFormatException);
      }
      expect(CommunityMarketSource.fromStorageKey('custom:bad'), isNull);
      expect(
        CommunityMarketSource.fromStorageKey('dshfind'),
        CommunityMarketSource.dshfind,
      );
    },
  );

  test('custom sources keep separate disk caches and never send another source ETag', () async {
    final dir = await Directory.systemTemp.createTemp('custom-market-');
    addTearDown(() => dir.delete(recursive: true));
    final cache = FileCommunityMarketCache(rootDir: () async => dir);
    final a = CommunityMarketSource.custom(
      'https://plugins.example/index.json?channel=a',
    );
    final b = CommunityMarketSource.custom(
      'https://plugins.example/index.json?channel=b',
    );
    final clock = DateTime.utc(2027);
    await fetchCommunityMarket(
      a,
      cache: cache,
      now: () => clock,
      get: (url, {etag}) async {
        expect(etag, isNull);
        return (text: jsonEncode(sampleIndex), etag: 'a-only');
      },
    );
    expect(a.id, isNot(b.id));
    expect(await cache.read(b.id), isNull);
    await expectLater(
      fetchCommunityMarket(
        b,
        cache: cache,
        now: () => clock,
        get: (url, {etag}) async {
          expect(etag, isNull);
          throw const MarketFetchException('offline');
        },
      ),
      throwsA(isA<MarketFetchException>()),
    );
    expect(await cache.read(a.id), isNotNull);
    // Recreating a source keeps the cache identity across app restarts.
    final restored = CommunityMarketSource.custom(a.canonicalUrl.toString());
    expect(await cache.read(restored.id), isNotNull);
  });

  testWidgets(
    'user can add, edit and remove a source from the community catalog',
    (tester) async {
      usePhoneView(tester);
      final carrier = FakePluginCarrier();
      final client = DshClient.withCarrier(carrier);
      addTearDown(client.close);
      final seen = <Uri>[];
      await tester.pumpWidget(
        testApp(
          const PluginsScreen(initialTab: PluginsTab.market),
          overrides: pluginOverrides(
            fakeHost(client),
            fetchIndex: (url) async {
              seen.add(url);
              return parseMarketIndex(sampleIndex, url);
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('社区目录'));
      await tester.pumpAndSettle();
      final settings = find.byTooltip('索引源');
      await tester.tap(settings);
      await tester.pumpAndSettle();
      final dialog = find.byType(AlertDialog);
      final input = find.descendant(
        of: dialog,
        matching: find.byType(TextField),
      );
      await tester.enterText(input, 'bad');
      await tester.tap(find.descendant(of: dialog, matching: find.text('保存')));
      await tester.pumpAndSettle();
      expect(dialog, findsOneWidget);
      const url = 'https://plugins.example/index.json';
      await tester.enterText(input, url);
      await tester.tap(find.descendant(of: dialog, matching: find.text('保存')));
      await tester.pumpAndSettle();
      expect(dialog, findsNothing);
      expect(seen, contains(Uri.parse(url)));
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString(communityMarketSourceKey), 'custom:$url');
      await tester.tap(settings);
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(input).controller!.text, url);
      const edited = 'https://another.example/index.json';
      await tester.enterText(input, edited);
      await tester.tap(find.descendant(of: dialog, matching: find.text('保存')));
      await tester.pumpAndSettle();
      expect(seen, contains(Uri.parse(edited)));
      await tester.tap(settings);
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: dialog, matching: find.text('删除')));
      await tester.pumpAndSettle();
      expect(prefs.getString(communityMarketSourceKey), 'dsh-market-pro');
    },
  );
}
