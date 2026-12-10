document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      if (!window.confirm(form.dataset.confirm)) event.preventDefault();
    });
  });

  const editor = document.querySelector('[data-editor]');
  const source = document.querySelector('[data-editor-source]');
  if (editor && source) {
    document.querySelectorAll('[data-command]').forEach((button) => {
      button.addEventListener('click', () => {
        const command = button.dataset.command;
        if (command === 'createLink') {
          const url = window.prompt('Enter the link URL (https://...)');
          if (!url) return;
          document.execCommand(command, false, url);
        } else {
          document.execCommand(command, false, button.dataset.value || null);
        }
        editor.focus();
      });
    });
    const form = editor.closest('form');
    form.addEventListener('submit', () => {
      source.value = editor.innerHTML;
      if (!editor.innerText.trim()) {
        event.preventDefault();
        editor.focus();
        const message = form.querySelector('[data-description-error]');
        if (message) message.hidden = false;
      }
    });
  }

  const imageInput = document.querySelector('#image');
  const imagePreview = document.querySelector('[data-image-preview]');
  const imageWrap = document.querySelector('[data-image-wrap]');
  if (imageInput && imagePreview && imageWrap) {
    imageInput.addEventListener('change', () => {
      const file = imageInput.files && imageInput.files[0];
      if (!file) return;
      imagePreview.src = URL.createObjectURL(file);
      imageWrap.hidden = false;
    });
  }

  const roleSelect = document.querySelector('[data-role-select]');
  const managerPermissions = document.querySelector('[data-manager-permissions]');
  if (roleSelect && managerPermissions) {
    const updatePermissions = () => {
      managerPermissions.hidden = roleSelect.value !== 'content_manager';
    };
    roleSelect.addEventListener('change', updatePermissions);
    updatePermissions();
  }
});
