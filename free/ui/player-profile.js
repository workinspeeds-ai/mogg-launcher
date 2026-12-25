const PLAYER_PROFILE_STYLES = {
  nebula: 'Туманность', ember: 'Угольки', aurora: 'Северное сияние', midnight: 'Полночь',
};
const PLAYER_PROFILE_MODES = {
  '': 'Не выбран', survival: 'Выживание', creative: 'Творческий', hardcore: 'Хардкор', servers: 'Серверы',
};

async function preparePlayerProfileImage(file, width, height) {
  if (file.size > 12_000_000) throw new Error('image size');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 4096 * 4096 || Math.min(bitmap.width, bitmap.height) < 16) throw new Error('image size');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h);
    return canvas.toDataURL('image/webp', .8).split(',')[1];
  } finally {
    bitmap.close();
  }
}

function playerProfileImageSrc(value) {
  return value && /^[A-Za-z0-9+/]+={0,2}$/.test(value) ? 'data:image/webp;base64,' + value : '';
}

const playerUsernameValue = value => value.trim().replace(/^@/, '');
const playerValidUsername = value => !value || /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(value);
const PLAYER_USERNAME_HINT = 'Используй латинские буквы, цифры или _. Первый символ не может быть цифрой.';
const PLAYER_USERNAME_TAKEN = 'Этот юзернейм занят. Попробуй другой.';
const PLAYER_USERNAME_SHORT = 'Нужно от 5 до 32 символов без @.';
const PLAYER_USERNAME_ERRORS = {
  username_bad: PLAYER_USERNAME_HINT,
  username_short: PLAYER_USERNAME_SHORT,
  username_taken: PLAYER_USERNAME_TAKEN,
};

async function openPlayerProfile(nick = null, handle = '') {
  const viewer = FR.data?.me?.nick;
  const from = document.activeElement;
  const card = openModal(`<div class="m-head"><div><h2>Игровой профиль</h2></div>
      <button class="m-x" aria-label="Закрыть">${X_ICON}</button></div>
      <p class="muted" role="status">Загружаю профиль…</p>`, nick ? 'player-view' : '');
  if (nick) card.querySelector('.m-x').focus({preventScroll:true});
  const info = card.querySelector('[role="status"]');
  // The launcher reuses one modal element. A delayed response must not overwrite
  // another conversation, another player's profile or a different dialog.
  const controller = new AbortController();
  const {signal} = controller;
  let usernameTimer;
  card.addEventListener('modalhide', () => {
    clearTimeout(usernameTimer);
    controller.abort();
    if (nick && from?.isConnected) from.focus({preventScroll:true});
  }, {once: true});
  document.addEventListener('mogg:account-changed', closeModal, {signal});
  if (nick) card.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      closeModal();
    }
  }, {signal});
  let response;
  try {
    response = await api.player_profile(nick);
    // A public search result is enough for an identity card, never for a private bio or photo.
    if (nick && response?.error === 'not_found' && !signal.aborted && !FR.data?.friends?.some(f => f.nick === nick)) {
      const found = await api.friends_search(handle || nick);
      if (found?.ok && found.nick === nick && found.state !== 'friend') {
        response = {ok:true, profile:{nick, username:handle.slice(1), limited:true, mine:false}};
      }
    }
  } catch {
    response = { error: 'net' };
  }
  if (signal.aborted || !info.isConnected || viewer !== FR.data?.me?.nick) return;
  if (!response?.ok) {
    info.textContent = ({
      auth: 'Свяжи аккаунт Mogg, чтобы открыть профиль.',
      not_found: 'Этот профиль недоступен.',
      rate: 'Слишком много запросов. Подожди минуту.',
    })[response?.error] || 'Не удалось загрузить профиль. Попробуй ещё раз.';
    return;
  }

  const profile = response.profile;
  const selectedStyle = Object.hasOwn(PLAYER_PROFILE_STYLES, profile.style) ? profile.style : 'nebula';
  info.outerHTML = `
    <div class="player-profile" data-style="${selectedStyle}">
      <div class="player-profile-cover" aria-hidden="true"><i></i><img alt="" hidden></div>
      <div class="player-profile-body">
        <div class="player-profile-identity">
          <div class="player-profile-avatar-actions">
            <button type="button" class="player-profile-avatar-trigger" aria-label="Действия с аватаркой" aria-expanded="false">
              ${frAvatar(profile.nick || '?', 'player-profile-avatar', profile.avatar)}
            </button>
            <div class="player-profile-avatar-menu" hidden>
              <button type="button" data-view-avatar>Посмотреть аватарку</button>
              ${profile.mine ? '<button type="button" data-change-avatar>Поменять аватарку</button>' : ''}
            </div>
          </div>
          <div><h3>${esc(profile.nick)}</h3><small data-profile-username hidden></small></div>
          <span class="player-profile-mode" data-profile-mode></span>
        </div>
        <p data-profile-bio></p>
      </div>
    </div>
    ${profile.limited ? '<p class="player-profile-limited muted">Игрок не открыл подробности профиля для поиска.</p>' : ''}
    ${profile.mine ? `<form class="player-profile-form">
      <input name="avatarFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      <input name="bannerFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      <div class="player-profile-fields">
        <label>Юзернейм
          <span class="player-username-field"><span aria-hidden="true">@</span><input name="username" maxlength="33" placeholder="username" autocomplete="off" spellcheck="false" autocapitalize="off" aria-describedby="playerUsernameStatus"></span>
          <small id="playerUsernameStatus" role="status"></small>
        </label>
        <div class="player-profile-banner-field">
          <span>Баннер</span>
          <div class="player-profile-banner-actions">
            <button type="button" data-profile-pick-banner>Выбрать фото</button>
            <button type="button" data-profile-remove-banner hidden>Убрать</button>
          </div>
        </div>
      </div>
      <label>О себе<textarea name="bio" maxlength="160" rows="2" placeholder="Напиши пару слов о себе"></textarea></label>
      <div class="player-profile-fields">
        <label>Обложка<select name="style">${Object.entries(PLAYER_PROFILE_STYLES).map(([key, title]) => `<option value="${key}">${title}</option>`).join('')}</select></label>
        <label>Любимый режим<select name="mode">${Object.entries(PLAYER_PROFILE_MODES).map(([key, title]) => `<option value="${key}">${title}</option>`).join('')}</select></label>
      </div>
      <label class="player-profile-visibility"><input name="visible" type="checkbox"> Показывать профиль друзьям и разрешить поиск по @юзернейму</label>
      ${typeof profile.publicProfile === 'boolean' ? '<label class="player-profile-visibility"><input name="publicProfile" type="checkbox"> Показывать полный профиль в поиске до добавления в друзья</label>' : ''}
      <div class="m-actions"><p class="muted" role="status" data-profile-status></p><button class="btn" type="submit" hidden>Сохранить</button></div>
    </form>` : ''}`;
  const preview = card.querySelector('.player-profile');
  const bio = preview.querySelector('[data-profile-bio]');
  const mode = preview.querySelector('[data-profile-mode]');
  const username = preview.querySelector('[data-profile-username]');
  const cover = preview.querySelector('.player-profile-cover img');
  const avatar = preview.querySelector('.player-profile-avatar');
  const savedAvatar = avatar.querySelector('img');
  const editAvatar = document.createElement('img');
  editAvatar.alt = '';
  const actions = avatar.closest('.player-profile-avatar-actions');
  const trigger = actions.querySelector('.player-profile-avatar-trigger');
  if (profile.limited) trigger.disabled = true;
  const menu = actions.querySelector('.player-profile-avatar-menu');
  const viewAvatar = menu.querySelector('[data-view-avatar]');
  const currentAvatar = () => editAvatar.getAttribute('src') || avatar.querySelector('img')?.src;
  function toggleAvatarMenu(open) {
    trigger.setAttribute('aria-expanded', String(open));
    menu.hidden = !open;
    if (open) viewAvatar.disabled = !currentAvatar();
  }
  trigger.onclick = () => toggleAvatarMenu(menu.hidden);
  card.addEventListener('click', event => {
    if (!actions.contains(event.target)) toggleAvatarMenu(false);
  }, {signal});
  actions.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.stopPropagation();
      toggleAvatarMenu(false);
      trigger.focus();
    }
  });
  viewAvatar.onclick = () => {
    toggleAvatarMenu(false);
    frImgView(currentAvatar());
  };
  if (profile.avatar?.startsWith('/api/avatar/') && !savedAvatar) {
    Promise.resolve(api.friends_avatar(profile.avatar)).then(src => {
      if (!signal.aborted && !avatar.querySelector('img') && typeof src === 'string' && src.startsWith('data:image/')) {
        const image = document.createElement('img');
        image.alt = '';
        image.src = src;
        avatar.classList.add('has-img');
        avatar.append(image);
      }
    }).catch(() => {});
  }
  let pendingAvatar, pendingBanner, savedAvatarData;
  const removeBanner = card.querySelector('[data-profile-remove-banner]');
  function render(value) {
    preview.dataset.style = value.style;
    username.hidden = !value.username || !playerValidUsername(value.username);
    username.textContent = username.hidden ? '' : '@' + value.username;
    const bannerSrc = playerProfileImageSrc(pendingBanner ?? profile.banner);
    cover.hidden = !bannerSrc;
    if (bannerSrc) cover.src = bannerSrc;
    if (removeBanner) removeBanner.hidden = !bannerSrc;
    const avatarSrc = playerProfileImageSrc(pendingAvatar ?? savedAvatarData ?? profile.avatar);
    if (avatarSrc) {
      editAvatar.src = avatarSrc;
      avatar.classList.add('has-img');
      avatar.append(editAvatar);
    }
    bio.textContent = value.bio || '';
    bio.hidden = !value.bio;
    mode.textContent = PLAYER_PROFILE_MODES[value.mode] || '';
    mode.hidden = !value.mode;
  }
  const form = card.querySelector('form');
  render({ ...profile, style: selectedStyle });
  if (!form) return;
  const fields = form.elements;
  menu.querySelector('[data-change-avatar]').onclick = () => {
    toggleAvatarMenu(false);
    fields.avatarFile.value = '';
    fields.avatarFile.click();
  };
  fields.username.value = profile.username || '';
  fields.bio.value = profile.bio;
  fields.style.value = selectedStyle;
  fields.mode.value = profile.mode;
  fields.visible.checked = profile.visible;
  if (fields.publicProfile) {
    fields.publicProfile.checked = profile.publicProfile;
    fields.publicProfile.disabled = !fields.visible.checked;
    fields.visible.oninput = () => {
      fields.publicProfile.disabled = !fields.visible.checked;
      if (!fields.visible.checked) fields.publicProfile.checked = false;
    };
  }
  form.querySelector('[data-profile-pick-banner]').onclick = () => {
    fields.bannerFile.value = '';
    fields.bannerFile.click();
  };
  const values = () => ({
    bio: fields.bio.value.trim(), style: fields.style.value,
    mode: fields.mode.value, visible: fields.visible.checked,
    ...(fields.publicProfile ? {publicProfile:fields.publicProfile.checked && fields.visible.checked} : {}),
    username: playerUsernameValue(fields.username.value),
  });
  let savedValues = values();
  const status = form.querySelector('[data-profile-status]');
  const usernameStatus = form.querySelector('#playerUsernameStatus');
  let usernameCheck = 0;
  function showUsernameStatus(message, error = false) {
    usernameStatus.textContent = message;
    fields.username.setAttribute('aria-invalid', String(error));
  }
  function usernameError(value) {
    if (value !== savedValues.username && value.length < 5) return PLAYER_USERNAME_SHORT;
    if (!playerValidUsername(value)) return PLAYER_USERNAME_HINT;
    return '';
  }
  let processing = 0, saving = false;
  const submit = form.querySelector('button[type="submit"]');
  const hasChanges = () => {
    const current = values();
    return Object.keys(savedValues).some(key => current[key] !== savedValues[key])
      || (pendingAvatar !== undefined && pendingAvatar !== savedAvatarData)
      || (pendingBanner !== undefined && pendingBanner !== (profile.banner || ''));
  };
  function updateSubmit() {
    submit.hidden = !hasChanges();
    submit.disabled = !!processing || saving;
  }
  for (const [input, width, height] of [[fields.avatarFile, 256, 256], [fields.bannerFile, 960, 320]]) {
    let selection = 0;
    input.addEventListener('change', async () => {
      if (!input.files[0]) return;
      const current = ++selection;
      processing++;
      updateSubmit();
      try {
        const encoded = await preparePlayerProfileImage(input.files[0], width, height);
        if (signal.aborted || selection !== current) return;
        if (input === fields.avatarFile) pendingAvatar = encoded;
        else pendingBanner = encoded;
        render(values());
        status.textContent = '';
      } catch {
        status.textContent = 'Не удалось открыть картинку. Выбери PNG, JPG, WebP или GIF до 12 МБ.';
      } finally {
        processing--;
        updateSubmit();
      }
    });
  }
  removeBanner.onclick = () => {
    if (processing) return;
    fields.bannerFile.value = '';
    pendingBanner = '';
    render(values());
    status.textContent = '';
    updateSubmit();
  };
  fields.username.addEventListener('input', () => {
    if (fields.username.value.startsWith('@')) fields.username.value = fields.username.value.slice(1);
    clearTimeout(usernameTimer);
    const current = ++usernameCheck;
    const value = values().username;
    const error = usernameError(value);
    if (error) {
      showUsernameStatus(error, true);
      return;
    }
    showUsernameStatus('');
    if (!value || value.toLowerCase() === (profile.username || '').toLowerCase()) return;
    usernameTimer = setTimeout(async () => {
      const result = await api.player_username_available(value).catch(() => null);
      if (signal.aborted || current !== usernameCheck || !result?.ok) return;
      showUsernameStatus(result.available ? 'Юзернейм свободен' : PLAYER_USERNAME_TAKEN, !result.available);
    }, 300);
  });
  form.addEventListener('input', () => {
    render(values());
    status.textContent = '';
    updateSubmit();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (processing || saving || !hasChanges()) return;
    const settings = values();
    const error = usernameError(settings.username);
    if (error) {
      showUsernameStatus(error, true);
      fields.username.focus();
      return;
    }
    saving = true;
    const avatarChange = pendingAvatar !== savedAvatarData ? pendingAvatar : undefined;
    const bannerChange = pendingBanner !== (profile.banner || '') ? pendingBanner : undefined;
    clearTimeout(usernameTimer);
    ++usernameCheck;
    updateSubmit();
    try {
      const result = await api.player_profile(null, {
        ...settings, ...(avatarChange !== undefined ? { avatar: avatarChange } : {}),
        ...(bannerChange !== undefined ? { banner: bannerChange } : {}),
      });
      if (signal.aborted) {
        if (result?.ok) frLoad().catch(() => {});
        return;
      }
      const usernameMessage = PLAYER_USERNAME_ERRORS[result?.error];
      status.textContent = result?.ok ? 'Сохранено'
        : usernameMessage ? ''
        : result?.error === 'ava_bad' ? 'Не удалось сохранить картинку.'
        : result?.error === 'rate' ? 'Слишком много запросов. Подожди минуту.' : 'Не удалось сохранить профиль.';
      if (values().username === settings.username && usernameMessage) {
        showUsernameStatus(usernameMessage, true);
        fields.username.focus();
      }
      if (result?.ok) {
        savedValues = settings;
        profile.username = settings.username;
        if (avatarChange !== undefined) savedAvatarData = avatarChange;
        if (bannerChange !== undefined) profile.banner = bannerChange;
        if (pendingAvatar === savedAvatarData) pendingAvatar = undefined;
        if (pendingBanner === (profile.banner || '')) pendingBanner = undefined;
        if (values().username === settings.username) {
          fields.username.value = settings.username;
          showUsernameStatus('');
        }
        updateSubmit();
        Promise.resolve().then(async () => {
          if (result.avatar && avatarChange) await frAvaPut(result.avatar, playerProfileImageSrc(avatarChange));
          await frLoad();
        }).catch(() => {});
      }
    } catch {
      status.textContent = 'Не удалось сохранить профиль.';
    } finally {
      saving = false;
      updateSubmit();
    }
  });
}
