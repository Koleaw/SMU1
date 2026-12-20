import { clear, element } from '../ui/dom.mjs';
import { icon } from '../ui/icons.mjs';
import { labelForPath } from '../metadata/content-coverage-registry.mjs';

function importIssue(issue, rows) {
  const message = typeof issue === 'string' ? issue : issue.userMessage || issue.message || issue.code;
  const row = rows.find(item => item.slug && message?.startsWith(`${item.collection}/${item.slug}: `));
  if (!row) return message;
  const detail = message.slice(`${row.collection}/${row.slug}: `.length);
  const match = /^([^:]+): Invalid input: expected (\w+), received (\w+)$/u.exec(detail);
  const types = { string: 'текст', number: 'число', boolean: 'значение true или false', array: 'список', object: 'объект', undefined: 'поле отсутствует', null: 'пустое значение' };
  const reason = match
    ? `«${labelForPath(match[1])}» (${match[1]}). Нужный тип — ${types[match[2]] || match[2]}. В файле — ${types[match[3]] || match[3]}.`
    : detail;
  return `Запись №${row.index + 1} · ${row.title || row.currentTitle || row.slug} (${row.collection}/${row.slug}). ${reason}`;
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = element('a', { href: url, download: filename });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function renderDataTools({ root, api, notifications, onApplied, onOpenRecord, confirmAction }) {
  clear(root);
  root.className = 'admin-main';
  const page = element('div', { className: 'admin-page', attrs: { id: 'adminJsonTools' } });
  const fileInput = element('input', { attrs: { id: 'adminJsonImportFile', type: 'file', accept: '.json,application/json' } });
  const mode = element('select', { attrs: { 'aria-label': 'Режим импорта' } }, [
    element('option', { text: 'Объединить — сохранить отсутствующие поля', attrs: { value: 'merge' } }),
    element('option', { text: 'Заменить записи из файла — с подтверждением', attrs: { value: 'replace' } })
  ]);
  const report = element('div', { className: 'admin-section-stack' });
  const applyButton = element('button', { className: 'admin-btn admin-btn--primary', disabled: true, attrs: { id: 'adminJsonImportApply', type: 'button' } }, ['Применить проверенный план']);
  const downloadReportButton = element('button', { className: 'admin-btn', hidden: true, attrs: { type: 'button' } }, ['Скачать отчёт проверки']);
  let preview = null;
  let previewMode = '';

  const previewButton = element('button', {
    className: 'admin-btn', attrs: { id: 'adminJsonImportPreview', type: 'button' },
    on: { click: async () => {
      const file = fileInput.files?.[0];
      if (!file) return notifications.toast('Сначала выберите JSON-файл.', { type: 'info' });
      previewButton.disabled = true;
      applyButton.disabled = true;
      preview = null;
      fileInput.disabled = true;
      mode.disabled = true;
      clear(report);
      report.append(element('div', { className: 'admin-skeleton', style: 'height:96px' }));
      try {
        let rawJson = await file.text();
        const payload = JSON.parse(rawJson);
        // Use the existing backend envelopes, including earlier catalog downloads.
        let scope = 'full-site';
        let collection = '';
        if (payload?.type === 'catalog_export' && payload.version === 1 && Array.isArray(payload.products)) {
          collection = 'products';
          rawJson = JSON.stringify({ type: 'smu1_content_collection', version: 1, collection, items: payload.products });
          scope = 'collection';
        } else if (payload?.type === 'smu1_content_collection') {
          scope = 'collection';
          collection = payload.collection;
        }
        preview = await api.importPreview({ rawJson, scope, collection, writeMode: mode.value });
        previewMode = mode.value;
        clear(report);
        const blockers = [...(preview.errors || []), ...(preview.blockers || [])];
        const rows = preview.rows || [];
        report.append(
          element('div', { className: `admin-alert ${blockers.length ? 'admin-alert--error' : 'admin-alert--success'}` }, [
            icon(blockers.length ? 'error' : 'check'),
            element('p', { text: blockers.length ? 'Импорт заблокирован. Ничего не записано.' : `План проверен: создать ${preview.created || 0}, обновить ${preview.updated || 0}, без изменений ${preview.skipped || 0}. Ничего ещё не записано.` })
          ]),
          element('div', { className: 'admin-section-stack' }, rows.map((row) => element('article', { className: 'admin-alert' }, [
            element('div', {}, [
              element('strong', { text: `№${row.index + 1} · ${row.title || row.currentTitle || row.slug || row.singleton} — ${row.errors?.length ? 'исправьте данные' : { create: 'создать', update: 'обновить', skip: 'без изменений' }[row.action] || row.action}` }),
              element('small', { text: [row.collection || row.singleton, row.slug].filter(Boolean).join('/') }),
              element('p', { text: [`Изменить: ${(row.changed || []).join(', ') || '—'}`, `Добавить: ${(row.added || []).join(', ') || '—'}`, `Убрать: ${(row.removed || []).join(', ') || '—'}`].join(' · ') })
            ])
          ]))),
          ...blockers.map((issue) => element('p', { className: 'admin-alert admin-alert--error', text: importIssue(issue, rows) })),
          ...(preview.warnings || []).map((issue) => element('p', { className: 'admin-alert admin-alert--warning', text: importIssue(issue, rows) })),
          element('details', { className: 'admin-details' }, [element('summary', { text: 'Технический отчёт preview' }), element('pre', { className: 'admin-json-editor', text: JSON.stringify(preview, null, 2), attrs: { tabindex: '0' } })])
        );
        downloadReportButton.hidden = false;
        applyButton.disabled = Boolean(blockers.length || !preview.canApply || !preview.operationId);
      } catch (error) {
        clear(report);
        report.append(element('div', { className: 'admin-alert admin-alert--error' }, [icon('error'), element('p', { text: error.message })]));
        applyButton.disabled = true;
        downloadReportButton.hidden = true;
      } finally { previewButton.disabled = false; fileInput.disabled = false; mode.disabled = false; }
    } }
  }, ['Сначала проверить файл']);

  downloadReportButton.addEventListener('click', () => {
    if (!preview) return;
    saveBlob(new Blob([`${JSON.stringify(preview, null, 2)}\n`], { type: 'application/json;charset=utf-8' }), `smu1-import-preview-${new Date().toISOString().slice(0, 10)}.json`);
  });
  mode.addEventListener('change', () => {
    preview = null;
    previewMode = '';
    applyButton.disabled = true;
    downloadReportButton.hidden = true;
    clear(report);
    notifications.toast('Режим изменён. Проверьте файл ещё раз перед применением.', { type: 'info' });
  });
  fileInput.addEventListener('change', () => {
    preview = null;
    previewMode = '';
    applyButton.disabled = true;
    downloadReportButton.hidden = true;
    clear(report);
  });

  applyButton.addEventListener('click', async () => {
    if (!preview?.operationId) return;
    let replaceConfirmed = false;
    if (previewMode === 'replace') {
      const answer = await confirmAction?.({
        title: 'Подтвердить замену набора данных?',
        copy: 'Записи из файла заменятся полностью, включая отсутствующие в JSON поля. Записи вне файла сохранятся. План применяется одной восстановимой транзакцией. Тестовый сайт не обновится.',
        details: [`Операция: ${preview.operationId}`, `Создать: ${preview.created || 0}; обновить: ${preview.updated || 0}`],
        danger: true,
        confirmLabel: 'Применить замену',
        inputLabel: 'Введите ЗАМЕНИТЬ',
        inputHint: 'Регистр важен.',
        expectedValue: 'ЗАМЕНИТЬ'
      });
      if (answer === null) return;
      replaceConfirmed = true;
    }
    applyButton.disabled = true;
    try {
      const result = await api.importApply({ operationId: preview.operationId, replaceConfirmed });
      notifications.toast('Все записи сохранены на компьютере. Тестовый сайт не обновлялся.', { type: 'success' });
      preview = null;
      fileInput.value = '';
      clear(report);
      downloadReportButton.hidden = true;
      await onApplied?.(result);
    } catch (error) {
      notifications.toast(error.message, { type: 'error', duration: 0 });
      applyButton.disabled = false;
    }
  });

  async function exportData(kind) {
    try {
      const result = kind === 'catalog' ? await api.exportCatalog() : await api.exportFullSite();
      saveBlob(result.blob, result.filename);
      notifications.toast(kind === 'catalog' ? 'Экспорт товаров скачан.' : 'Данные сайта скачаны. Фотографии нужно сохранить отдельно.', { type: 'success' });
    } catch (error) { notifications.toast(error.message, { type: 'error' }); }
  }

  page.append(
    element('div', { className: 'admin-page__heading' }, [element('div', {}, [element('h1', { text: 'Настройки и дополнительно' }), element('p', { text: 'Контакты компании, навигация и перенос данных без ручного редактирования JSON.' })])]),
    element('section', { className: 'admin-card' }, [
      element('div', { className: 'admin-card__header' }, [element('div', {}, [element('h2', { text: 'Настройки сайта' }), element('p', { text: 'Обычные настройки открываются как понятные формы. JSON ниже нужен только для переноса данных.' })])]),
      element('div', { className: 'admin-card__body admin-quick-actions' }, [
        element('button', { className: 'admin-btn admin-btn--primary', attrs: { type: 'button' }, on: { click: () => onOpenRecord?.({ collection: 'site-settings', slug: 'global' }) } }, [icon('settings'), 'Компания и контакты']),
        element('button', { className: 'admin-btn', attrs: { type: 'button' }, on: { click: () => onOpenRecord?.({ collection: 'navigation', slug: 'navigation' }) } }, [icon('pages'), 'Навигация и шапка']),
        element('button', { className: 'admin-btn', attrs: { type: 'button' }, on: { click: () => onOpenRecord?.({ collection: 'yandex', slug: 'yandex' }) } }, [icon('external'), 'Карта и Яндекс'])
      ])
    ]),
    element('section', { className: 'admin-card' }, [element('div', { className: 'admin-card__header' }, [element('h2', { text: 'Скачать данные' })]), element('div', { className: 'admin-card__body admin-section-stack' }, [
      element('div', { className: 'admin-alert' }, [icon('info'), element('p', { text: 'В файл JSON попадут записи сайта, навигация и настройки карты. Сами фотографии в него не входят. Для переноса вместе с фотографиями создайте полную резервную копию.' })]),
      element('div', { className: 'admin-quick-actions' }, [
        element('button', { className: 'admin-btn admin-btn--primary', attrs: { id: 'adminJsonExportFullSite', type: 'button' }, on: { click: () => void exportData('full') } }, ['Скачать данные всего сайта (JSON)']),
        element('button', { className: 'admin-btn', attrs: { type: 'button' }, on: { click: () => void exportData('catalog') } }, ['Экспорт товаров для массовой правки'])
      ])
    ])]),
    element('section', { className: 'admin-card', style: 'margin-top:18px' }, [element('div', { className: 'admin-card__header' }, [element('h2', { text: 'Импорт JSON' })]), element('div', { className: 'admin-card__body admin-section-stack' }, [
      element('p', { text: 'Выберите экспорт всего сайта или коллекцию smu1_content_collection (products или projects). Если slug совпадает, запись обновится. С новым slug появится отдельная запись. При объединении пропущенные поля сохранятся. Переданный массив заменит весь список, а [] очистит его. Перед сохранением проверьте план изменений. Импорт не публикует сайт.' }),
      fileInput,
      mode,
      element('div', { className: 'admin-quick-actions' }, [previewButton, applyButton, downloadReportButton]),
      report
    ])])
  );
  root.append(page);
}
