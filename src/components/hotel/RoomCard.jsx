import { useState, useEffect, useRef } from 'react';
import { BedDouble, ShieldCheck, Check, Ruler, Eye, Users, Images, X, Info } from 'lucide-react';
import PhotoViewer from './PhotoViewer';
import { getImageUrl } from '../../utils/image';
import { MEAL_LABELS, nightlyPrice, offerPrice, offerDiscount, fmt } from './ratePlans';

/**
 * One room type on the hotel page, in two columns: the room (photo, facts, top amenities, "Room
 * details" for the rest) on the left, every rate plan on the right with its meals, cancellation,
 * price and a Select button. A room without its own photos shows the hotel's main photo, labelled.
 */
const Fact = ({ icon: Icon, children }) => (
  <span className="inline-flex items-center gap-1.5 text-sm text-gray-600"><Icon size={15} className="text-gray-400" aria-hidden="true" /> {children}</span>
);

const RatePlanRow = ({ plan, nights, selected, disabled, onSelect }) => {
  const perNight = nightlyPrice(plan);
  const total = perNight * nights;
  const totalAfter = plan.offer ? total - offerDiscount(plan.offer, total) : total;
  const meal = MEAL_LABELS[plan.mealPlan] || MEAL_LABELS.NONE;
  const freeCancel = /free/i.test(plan.cancellationPolicy || '');
  return (
    <li className={`flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3.5 ${selected ? 'bg-brand-50/60' : ''}`}>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-gray-900">{plan.name}</p>
        <p className="text-sm text-gray-700 mt-0.5">{meal}</p>
        {plan.cancellationPolicy && (
          <p className={`text-xs mt-1 flex items-center gap-1 ${freeCancel ? 'text-green-700' : 'text-gray-500'}`}>
            <ShieldCheck size={13} aria-hidden="true" /> {plan.cancellationPolicy}
          </p>
        )}
        {plan.offer && (
          <p className="mt-1.5 inline-flex px-2 py-0.5 rounded-md bg-green-50 border border-green-200 text-green-700 text-xs font-bold">{plan.offer.label} · {plan.offer.name}</p>
        )}
      </div>
      <div className="flex sm:flex-col items-end sm:items-end justify-between gap-2 sm:gap-1 shrink-0 sm:text-right">
        <div className="text-right">
          {plan.offer && <p className="text-xs text-gray-400 line-through tabular-nums">{fmt(perNight)}</p>}
          <p className="text-xl font-bold text-gray-900 tabular-nums">{fmt(offerPrice(plan))}<span className="text-xs font-normal text-gray-500"> /night</span></p>
          {nights > 1 && <p className="text-xs text-gray-500 tabular-nums">{fmt(totalAfter)} for {nights} nights</p>}
          <p className="text-[11px] text-gray-400">+ GST</p>
        </div>
        <button
          type="button" onClick={() => onSelect(plan)} disabled={disabled} aria-pressed={selected}
          className={`min-w-[112px] px-4 py-2.5 rounded-lg text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${selected ? 'bg-brand-600 text-white' : 'border-2 border-brand-600 text-brand-700 hover:bg-brand-50'}`}
        >
          {selected ? <span className="inline-flex items-center gap-1"><Check size={16} aria-hidden="true" /> Selected</span> : 'Select'}
        </button>
      </div>
    </li>
  );
};

/** Everything about the room: photos, facts, full description and all amenities. */
const RoomDetails = ({ roomType, photos, facts, amenities, onPhotos, onClose }) => {
  const closeRef = useRef(null);
  const closeFn = useRef(onClose);
  closeFn.current = onClose;
  useEffect(() => {
    const prev = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') closeFn.current(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; prev?.focus?.(); };
  }, []);
  return (
  <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby={`rd-${roomType.id}`}>
    <button type="button" aria-label="Close" className="absolute inset-0 bg-gray-900/60" onClick={onClose} />
    <div className="relative w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl">
      <div className="sticky top-0 bg-white border-b border-gray-100 px-5 py-4 flex items-center justify-between">
        <h3 id={`rd-${roomType.id}`} className="text-lg font-bold text-gray-900">{roomType.name}</h3>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-gray-100"><X size={18} /></button>
      </div>
      <div className="p-5 space-y-5">
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {photos.slice(0, 6).map((p, i) => (
              <button key={p.url} type="button" onClick={() => onPhotos(i)} className="aspect-[4/3] rounded-lg overflow-hidden bg-gray-100"><img src={getImageUrl(p.url, 400)} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} className="w-full h-full object-cover" /></button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-2">{facts.map(([I, t]) => <Fact key={t} icon={I}>{t}</Fact>)}</div>
        {roomType.description && <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{roomType.description}</p>}
        {amenities.length > 0 && (
          <div>
            <p className="text-sm font-bold text-gray-900 mb-2">Room amenities</p>
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-sm text-gray-700">
              {amenities.map((a) => <li key={a} className="flex items-start gap-1.5"><Check size={15} className="text-green-700 shrink-0 mt-0.5" aria-hidden="true" />{a}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  </div>
  );
};

const RoomCard = ({ roomType, nights, selectedRatePlanId, onSelect, tooSmallFor = null, fallbackPhoto = null }) => {
  const [viewer, setViewer] = useState(null);
  const [details, setDetails] = useState(false);
  // Primary photo first, then the rest; a room without photos shows the hotel's main photo
  const own = [...(roomType.images || [])].filter((i) => i?.url).sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary))).map((i) => ({ url: i.url }));
  const photos = own.length ? own : fallbackPhoto ? [{ url: fallbackPhoto }] : [];
  const isFallback = !own.length && Boolean(fallbackPhoto);
  const photo = photos[0]?.url;
  const soldOut = roomType.availableForStay === 0;
  const fewLeft = !soldOut && roomType.availableForStay != null && roomType.availableForStay <= 3;
  const facts = [
    roomType.roomSize && roomType.roomSize !== 'Standard' && [Ruler, roomType.roomSize],
    roomType.bedType && [BedDouble, roomType.bedType],
    roomType.viewType && [Eye, roomType.viewType],
    [Users, `Up to ${roomType.maxOccupancy || 2} guest${(roomType.maxOccupancy || 2) === 1 ? '' : 's'}`],
  ].filter(Boolean);
  const amenities = (Array.isArray(roomType.amenities) ? roomType.amenities : []).filter(Boolean).map((a) => String(a).split(':')[0]);
  const plans = roomType.ratePlans || [];
  const fromPrice = plans.length ? Math.min(...plans.map((p) => offerPrice(p))) : null;

  return (
    <article className={`rounded-2xl border overflow-hidden bg-white shadow-sm ${selectedRatePlanId ? 'border-brand-300 ring-1 ring-brand-200' : 'border-gray-200'}`}>
      <div className="grid md:grid-cols-[17rem_1fr]">
        {/* The room */}
        <div className="p-4 md:border-r border-gray-100 bg-gray-50/40">
          <div className="relative w-full h-44 rounded-xl overflow-hidden bg-gray-100">
            {photo ? (
              <button type="button" onClick={() => setViewer(0)} className="group block w-full h-full" aria-label={isFallback ? `Photo of the hotel (no photos of ${roomType.name} yet)` : `See ${photos.length} photo${photos.length === 1 ? '' : 's'} of ${roomType.name}`}>
                <img src={getImageUrl(photo, 800)} alt={isFallback ? '' : roomType.name} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                {isFallback
                  ? <span className="absolute bottom-2 left-2 px-2 py-1 rounded-md bg-black/60 text-white text-xs font-semibold">Hotel photo</span>
                  : <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-black/60 text-white text-xs font-semibold"><Images size={13} aria-hidden="true" /> {photos.length}</span>}
              </button>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-gray-400"><BedDouble size={32} aria-hidden="true" /><span className="text-xs">Photos coming soon</span></div>
            )}
          </div>
          {viewer !== null && <PhotoViewer photos={photos} start={viewer} title={roomType.name} filters={false} onClose={() => setViewer(null)} />}
          <div className="mt-3 flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-lg font-bold text-gray-900 leading-snug">{roomType.name}</h3>
            {soldOut && <span className="px-2 py-0.5 rounded-md bg-red-50 text-red-700 text-xs font-bold">Sold out</span>}
            {fewLeft && <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 text-xs font-bold">Only {roomType.availableForStay} left</span>}
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1.5">{facts.map(([I, t]) => <Fact key={t} icon={I}>{t}</Fact>)}</div>
          {amenities.length > 0 && (
            <ul className="mt-3 grid grid-cols-2 gap-x-2 gap-y-1 text-xs text-gray-600">
              {amenities.slice(0, 4).map((a) => <li key={a} className="flex items-center gap-1 truncate"><Check size={12} className="text-green-700 shrink-0" aria-hidden="true" /><span className="truncate">{a}</span></li>)}
            </ul>
          )}
          <button type="button" onClick={() => setDetails(true)} className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 hover:text-navy-900 hover:underline">
            <Info size={14} aria-hidden="true" /> Room details{amenities.length > 4 ? ` · ${amenities.length} amenities` : ''}
          </button>
          {tooSmallFor && (
            <p className="mt-2 text-sm font-semibold text-amber-800">
              Fits up to {roomType.maxOccupancy || 2} guests: too small for {tooSmallFor.multi ? `room ${tooSmallFor.room} ` : ''}({tooSmallFor.guests} guests).{tooSmallFor.multi ? '' : ' Add a room for the others.'}
            </p>
          )}
        </div>

        {/* Its rate plans */}
        <div className="min-w-0 flex flex-col">
          {plans.length > 0 ? (
            <>
              <p className="px-4 pt-3 pb-2 text-xs font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100">{plans.length} option{plans.length === 1 ? '' : 's'}{fromPrice ? ` · from ${fmt(fromPrice)} a night` : ''}</p>
              <ul className="divide-y divide-gray-100" aria-label={`${roomType.name} rate plans`}>
                {plans.map((p) => (
                  <RatePlanRow key={p.id} plan={p} nights={nights} selected={selectedRatePlanId === p.id} disabled={soldOut || !!tooSmallFor} onSelect={(plan) => onSelect(roomType, plan)} />
                ))}
              </ul>
            </>
          ) : (
            <p className="px-4 py-6 text-sm text-gray-400">No rates for this room yet.</p>
          )}
        </div>
      </div>
      {details && <RoomDetails roomType={roomType} photos={photos} facts={facts} amenities={amenities} onPhotos={(i) => { setDetails(false); setViewer(i); }} onClose={() => setDetails(false)} />}
    </article>
  );
};

export default RoomCard;
