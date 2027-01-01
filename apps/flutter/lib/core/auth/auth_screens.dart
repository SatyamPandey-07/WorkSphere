import 'package:flutter/material.dart';
import 'auth_flow.dart';

class SignInScreen extends StatefulWidget {
  const SignInScreen({
    super.key,
    required this.authService,
    required this.sessionStore,
    required this.onAuthenticated,
    this.intendedRoute,
    this.onStartOAuth,
  });

  final EmailPasswordAuthService authService;
  final AuthSessionStore sessionStore;
  final ValueChanged<String> onAuthenticated;
  final String? intendedRoute;
  final VoidCallback? onStartOAuth;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate() || _submitting) return;

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final tokens = await widget.authService.signIn(
        email: _emailController.text.trim(),
        password: _passwordController.text,
      );
      await widget.sessionStore.saveTokens(tokens);
      if (!mounted) return;
      widget.onAuthenticated(sanitizeRedirectRoute(widget.intendedRoute));
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Sign in failed. Please check your credentials.';
      });
    } finally {
      if (mounted) {
        setState(() {
          _submitting = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Sign In')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextFormField(
                controller: _emailController,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(
                  labelText: 'Email',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  final text = value?.trim() ?? '';
                  if (text.isEmpty || !text.contains('@')) {
                    return 'Enter a valid email address';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _passwordController,
                obscureText: true,
                decoration: const InputDecoration(
                  labelText: 'Password',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  if ((value ?? '').length < 6) {
                    return 'Password must be at least 6 characters';
                  }
                  return null;
                },
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(
                  _error!,
                  style: const TextStyle(color: Colors.red),
                ),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _submitting ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Sign In'),
              ),
              if (widget.onStartOAuth != null) ...[
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: _submitting ? null : widget.onStartOAuth,
                  icon: const Icon(Icons.login),
                  label: const Text('Continue with OAuth'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class OAuthCallbackScreen extends StatefulWidget {
  const OAuthCallbackScreen({
    super.key,
    required this.callbackUri,
    required this.sessionStore,
    required this.onAuthenticated,
    this.onRetry,
  });

  final Uri callbackUri;
  final AuthSessionStore sessionStore;
  final ValueChanged<String> onAuthenticated;
  final VoidCallback? onRetry;

  @override
  State<OAuthCallbackScreen> createState() => _OAuthCallbackScreenState();
}

class _OAuthCallbackScreenState extends State<OAuthCallbackScreen> {
  String? _error;

  @override
  void initState() {
    super.initState();
    _processCallback();
  }

  Future<void> _processCallback() async {
    final result = parseOAuthCallbackUri(widget.callbackUri);
    if (!result.isSuccess || result.tokens == null) {
      setState(() {
        _error = result.errorMessage ?? 'OAuth callback failed.';
      });
      return;
    }

    await widget.sessionStore.saveTokens(result.tokens!);
    if (!mounted) return;
    widget.onAuthenticated(sanitizeRedirectRoute(result.redirectTo));
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Authentication Error')),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.error_outline, size: 48),
                const SizedBox(height: 12),
                Text(_error!, textAlign: TextAlign.center),
                if (widget.onRetry != null) ...[
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: widget.onRetry,
                    child: const Text('Back to Sign In'),
                  ),
                ],
              ],
            ),
          ),
        ),
      );
    }

    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(),
            SizedBox(height: 12),
            Text('Completing sign in...'),
          ],
        ),
      ),
    );
  }
}
