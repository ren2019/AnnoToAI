const colorScheme = matchMedia('(prefers-color-scheme: dark)');

function reportTheme() {
  void chrome.runtime.sendMessage({ type: 'toolbar-theme', dark: colorScheme.matches }).catch(() => undefined);
}

colorScheme.addEventListener('change', reportTheme);
reportTheme();
