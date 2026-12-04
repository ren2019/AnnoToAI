const { version, homepage_url: repository } = chrome.runtime.getManifest();
const { getMessage } = chrome.i18n;
document.documentElement.lang = getMessage('languageTag');
document.title = getMessage('about');
document.querySelector('#version').textContent = getMessage('version', version);
document.querySelector('nav').setAttribute('aria-label', getMessage('projectInfo'));
for (const node of document.querySelectorAll('[data-message]')) node.textContent = getMessage(node.dataset.message);
for (const node of document.querySelectorAll('[data-label]')) {
  const label = getMessage(node.dataset.label);
  node.setAttribute('aria-label', label);
  node.title = label;
}
document.querySelector('#repository').href = repository;
document.querySelector('#issues').href = `${repository}/issues`;
