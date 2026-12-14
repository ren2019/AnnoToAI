const { version, version_name, homepage_url: repository } = chrome.runtime.getManifest();
const { getMessage } = chrome.i18n;
document.documentElement.lang = getMessage('languageTag');
document.title = getMessage('about');
document.querySelector('#version').textContent = getMessage('version', version);
if (/\(git [0-9a-f]{7}\)$/.test(version_name)) {
  fetch('build.json', { cache: 'no-store' }).then(response => response.json()).then(({ commit }) => {
    const code = document.createElement('code');
    code.textContent = commit;
    document.querySelector('#version').append(document.createElement('br'), code);
  });
}
document.querySelector('nav').setAttribute('aria-label', getMessage('projectInfo'));
for (const node of document.querySelectorAll('[data-message]')) node.textContent = getMessage(node.dataset.message);
for (const node of document.querySelectorAll('[data-label]')) {
  const label = getMessage(node.dataset.label);
  node.setAttribute('aria-label', label);
  node.title = label;
}
document.querySelector('#repository').href = repository;
document.querySelector('#issues').href = `${repository}/issues`;
