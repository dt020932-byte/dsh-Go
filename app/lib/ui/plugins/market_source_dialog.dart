import 'package:flutter/material.dart';

import '../../l10n/l10n.dart';
import '../../state/plugins_state.dart';
import '../common/app_dialog.dart';

Future<CommunityMarketSource?> showMarketSourceDialog(
  BuildContext context,
  CommunityMarketSource source,
) => showAppDialog<CommunityMarketSource>(
  context: context,
  builder: (_) => _MarketSourceDialog(source: source),
);

class _MarketSourceDialog extends StatefulWidget {
  const _MarketSourceDialog({required this.source});
  final CommunityMarketSource source;

  @override
  State<_MarketSourceDialog> createState() => _MarketSourceDialogState();
}

class _MarketSourceDialogState extends State<_MarketSourceDialog> {
  late final _url = TextEditingController(
    text: widget.source.isCustom ? '${widget.source.canonicalUrl}' : '',
  );
  bool _invalid = false;

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  void _save() {
    try {
      Navigator.pop(context, CommunityMarketSource.custom(_url.text));
    } on FormatException {
      setState(() => _invalid = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AlertDialog(
      title: Text(l10n.enginePluginIndexSources),
      scrollable: true,
      content: TextField(
        controller: _url,
        autofocus: true,
        keyboardType: TextInputType.url,
        autocorrect: false,
        enableSuggestions: false,
        onSubmitted: (_) => _save(),
        decoration: InputDecoration(
          labelText: l10n.enginePluginIndexUrl,
          hintText: 'https://example.com/index.json',
          errorText: _invalid ? l10n.engineFieldHttpUrlHint : null,
        ),
      ),
      actions: [
        if (widget.source.isCustom)
          TextButton(
            onPressed: () =>
                Navigator.pop(context, CommunityMarketSource.dshMarketPro),
            child: Text(l10n.commonDelete),
          ),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.commonCancel),
        ),
        FilledButton(onPressed: _save, child: Text(l10n.commonSave)),
      ],
    );
  }
}
