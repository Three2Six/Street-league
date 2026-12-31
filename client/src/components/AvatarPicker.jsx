import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext.jsx';
import { STANDARD_AVATARS, FOUNDER_AVATARS } from '../avatars.js';
import { CAR_TYPES, PAINTS, carAvatar, carSvg, parseAvatar } from '../carIcons.js';

function CarPreview({ type, paint, size = 1 }) {
  return <span className="car-preview" style={{ transform: `scale(${size})` }} dangerouslySetInnerHTML={{ __html: carSvg(type, paint) }} />;
}

const FOUNDER_AVATAR_LABEL_KEYS = { '👻': 'avatar.ghost', '🐌': 'avatar.snail' };

// A small popover on the navbar letting a driver pick which car/vehicle marks them on the map.
export default function AvatarPicker() {
  const { t } = useTranslation();
  const { user, setAvatar } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const current = parseAvatar(user.avatar);
  const currentType = current.kind === 'car' ? current.type : 'sports';
  const currentPaint = current.kind === 'car' ? current.paint : PAINTS[0].hex;

  const pick = async (avatar, close = true) => {
    if (avatar === user.avatar) {
      if (close) setOpen(false);
      return;
    }
    setBusy(true);
    try {
      await setAvatar(avatar);
      if (close) setOpen(false);
    } catch {
      // transient network hiccup — picker stays open so the driver can just try again
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="avatar-picker">
      <button className="avatar-picker-trigger" onClick={() => setOpen((o) => !o)} title={t('avatar.chooseMarker')}>
        {current.kind === 'car' ? <CarPreview type={current.type} paint={current.paint} size={0.7} /> : current.value}
      </button>
      {open && (
        <>
          <div className="avatar-picker-backdrop" onClick={() => setOpen(false)} />
          <div className="avatar-picker-menu">
            <div className="avatar-picker-divider">Your ride</div>
            <div className="car-type-grid">
              {CAR_TYPES.map((c) => (
                <button
                  key={c.id}
                  className={`car-type-option ${current.kind === 'car' && current.type === c.id ? 'active' : ''}`}
                  disabled={busy}
                  title={c.label}
                  onClick={() => pick(carAvatar(c.id, currentPaint), false)}
                >
                  <CarPreview type={c.id} paint={currentPaint} />
                  <span className="car-type-label">{c.label}</span>
                </button>
              ))}
            </div>
            <div className="avatar-picker-divider">Paint</div>
            <div className="paint-grid">
              {PAINTS.map((p) => (
                <button
                  key={p.hex}
                  className={`paint-swatch ${current.kind === 'car' && current.paint === p.hex ? 'active' : ''}`}
                  style={{ background: p.hex }}
                  disabled={busy}
                  title={p.label}
                  aria-label={p.label}
                  onClick={() => pick(carAvatar(currentType, p.hex), false)}
                />
              ))}
            </div>
            <div className="avatar-picker-divider">Classic</div>
            {STANDARD_AVATARS.map((a) => (
              <button
                key={a}
                className={`avatar-option ${a === user.avatar ? 'active' : ''}`}
                disabled={busy}
                onClick={() => pick(a)}
              >
                {a}
              </button>
            ))}
            {user.founder && (
              <>
                <div className="avatar-picker-divider">{t('avatar.founderExclusive')}</div>
                {FOUNDER_AVATARS.map((a) => (
                  <button
                    key={a}
                    className={`avatar-option founder ${a === user.avatar ? 'active' : ''}`}
                    disabled={busy}
                    onClick={() => pick(a)}
                    title={t(FOUNDER_AVATAR_LABEL_KEYS[a])}
                  >
                    {a}
                  </button>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
