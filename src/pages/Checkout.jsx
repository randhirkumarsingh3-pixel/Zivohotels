import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBooking } from '../context/BookingContext';
import { createBooking, cancelBooking, createPaymentOrder, verifyPaymentApi, previewBookingApi, getPublicConfig, trackEvent, getMyProfile, getMyWallet } from '../services/api.js';
import { useAuth } from '../context/AuthContext';
import { saveVoucher } from '../utils/voucher';
import { 
  CheckCircle2, ShieldCheck, CreditCard, Building, 
  PieChart, Clock, AlertTriangle, User, Mail, 
  Phone, BedDouble, CalendarDays, Users, Lock, ChevronRight,
  ArrowLeft, Briefcase, Download, Tag, Award, Wallet, Crown
} from 'lucide-react';
import { useAllExperiments } from '../context/ExperimentContext';
import { getImageUrl } from '../utils/image';
import { GST_STATES } from '../utils/gstStates';
import usePageTitle from '../hooks/usePageTitle';
import { occupancyOf, occParams, roomGuestsLabel } from '../utils/occupancy';
import { payForBooking, deadlineLabel } from '../utils/payBooking';
import { payLaterDeadline } from '../utils/payLater';
import { hotelPath } from '../utils/hotelPath';

const useCountdown = (expiresAt) => {
  const [timeLeft, setTimeLeft] = useState(null);

  useEffect(() => {
    if (!expiresAt) { setTimeLeft(null); return; }
    const tick = () => {
      const diff = Math.floor((new Date(expiresAt) - Date.now()) / 1000);
      setTimeLeft(diff > 0 ? diff : 0);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [expiresAt]);

  if (timeLeft === null) return null;
  const m = String(Math.floor(timeLeft / 60)).padStart(2, '0');
  const s = String(timeLeft % 60).padStart(2, '0');
  return { display: `${m}:${s}`, expired: timeLeft === 0 };
};

const Checkout = () => {
  usePageTitle('Confirm and pay');
  const navigate = useNavigate();
  const { selectedHotel, searchParams, clearBooking } = useBooking();
  const allExperiments = useAllExperiments();
  
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [bookingRef, setBookingRef] = useState('');
  const [error, setError] = useState('');
  const [paymentType, setPaymentType] = useState('PREPAID');
  const [agreed, setAgreed] = useState(false);

  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const handleForm = (e) => setForm(p => ({ ...p, [e.target.name]: e.target.value }));

  // The rooms chosen on the hotel page: type, plan and guests of each (older selections: one type
  // and plan for all rooms, guests from the search)
  const stayRooms = selectedHotel?.roomSelections?.length
    ? selectedHotel.roomSelections
    : occupancyOf(searchParams).map((r) => ({ ...r, roomType: selectedHotel?.selectedRoomType, ratePlan: selectedHotel?.selectedRatePlan }));
  const multiRoom = stayRooms.length > 1;
  const roomLines = stayRooms.map((r) => ({
    roomTypeId: r.roomType?.id || selectedHotel?.defaultRoomTypeId,
    ratePlanId: r.ratePlan?.id || selectedHotel?.defaultRatePlanId,
    adults: r.adults, children: r.children || 0,
  }));
  const roomLinesKey = JSON.stringify(roomLines);
  const stayTotals = { adults: roomLines.reduce((t, r) => t + r.adults, 0), children: roomLines.reduce((t, r) => t + r.children, 0) };
  // Lead guest of each room (one name per room). Room 1 is the person booking unless changed.
  const [roomGuests, setRoomGuests] = useState([]);
  const bookerName = `${form.firstName} ${form.lastName}`.trim();
  const leadGuest = (i) => (roomGuests[i] !== undefined ? roomGuests[i] : i === 0 ? bookerName : '');
  const setLeadGuest = (i, v) => setRoomGuests((g) => { const n = [...g]; n[i] = v; return n; });

  // Logged-in users choose whether they are the guest (details filled from their profile) or are
  // booking for someone else (details entered for that guest)
  const { user } = useAuth();
  const [travellerType, setTravellerType] = useState('self');
  const [profile, setProfile] = useState(null);
  const fillFromProfile = useCallback((p) => {
    if (!p) return;
    const [first, ...rest] = String(p.name || '').trim().split(/\s+/);
    setForm({ firstName: first || '', lastName: rest.join(' '), email: p.email || '', phone: p.phone || '' });
  }, []);
  useEffect(() => {
    if (!user) return;
    getMyProfile()
      .then(p => { setProfile(p); fillFromProfile(p); })
      .catch(() => fillFromProfile(user));
  }, [user, fillFromProfile]);
  const chooseTraveller = (type) => {
    setTravellerType(type);
    if (type === 'self') fillFromProfile(profile || user);
    else setForm({ firstName: '', lastName: '', email: '', phone: '' });
  };

  // Optional company details for a GST invoice
  const [withCompany, setWithCompany] = useState(false);
  const [company, setCompany] = useState({ name: '', gstin: '', address: '' });
  // GST: an individual's invoice of ₹50,000 or more carries their billing address and state
  const [billing, setBilling] = useState({ address: '', stateCode: '' });
  const handleCompany = (e) => setCompany(c => ({ ...c, [e.target.name]: e.target.name === 'gstin' ? e.target.value.toUpperCase() : e.target.value }));
  const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  const [confirmedBookingId, setConfirmedBookingId] = useState(null);
  // Reserve now, pay later: the tentative booking just made (shown with its deadline and Pay now)
  const [reservation, setReservation] = useState(null);
  const [payingNow, setPayingNow] = useState(false);
  const [voucherBusy, setVoucherBusy] = useState(false);

  const pendingBookingRef = useRef(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const countdown = useCountdown(expiresAt);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [config, setConfig] = useState({ partialPaymentPercent: 30, prepaidDiscountPercent: 5 });
  // Reserve now, pay later: when payment would be due for this stay (null: check-in too close)
  const payLaterBy = searchParams.checkIn && config.payLater?.enabled !== false
    ? payLaterDeadline({ checkIn: searchParams.checkIn, settings: { enabled: true, hours: config.payLater?.hours || 24 } })
    : null;
  useEffect(() => { if (paymentType === 'PAY_AT_HOTEL' && !payLaterBy) setPaymentType('PREPAID'); }, [paymentType, payLaterBy]);
  // Promo code: sent with the preview (and the booking); the best offer the guest qualifies for is
  // applied by the server, automatic offers included
  const [promoInput, setPromoInput] = useState('');
  const [promoCode, setPromoCode] = useState('');
  // Zivo Rewards: points the guest chose to use (0 = not using)
  const [usePoints, setUsePoints] = useState(0);
  // Zivo Cash: pay what's due now (or part of it) from the guest's wallet
  const [walletBalance, setWalletBalance] = useState(0);
  const [useWallet, setUseWallet] = useState(false);
  useEffect(() => {
    if (user?.role === 'CUSTOMER') getMyWallet().then((w) => setWalletBalance(w?.balance || 0)).catch(() => {});
  }, [user]);

  useEffect(() => {
    getPublicConfig().then(res => setConfig(res.data)).catch(console.error);
  }, []);

  const fetchPreview = useCallback(async () => {
    if (!selectedHotel || !searchParams.checkIn || !searchParams.checkOut) return;
    setFetchingPreview(true);
    try {
      const res = await previewBookingApi({
        hotelId: selectedHotel.id,
        roomTypeId: roomLines[0].roomTypeId,
        ratePlanId: roomLines[0].ratePlanId,
        checkIn: searchParams.checkIn,
        checkOut: searchParams.checkOut,
        adults: stayTotals.adults,
        children: stayTotals.children,
        extraBeds: 0,
        rooms: roomLines.length,
        roomLines,
        paymentType,
        ...(promoCode ? { promoCode } : {}),
        ...(usePoints > 0 ? { usePoints } : {})
      });
      setPreview(res.data);
      setPreviewError('');
    } catch (err) {
      console.error('Preview failed:', err);
      // Without a price the page showed ₹0 and still let the guest continue
      setPreview(null);
      setPreviewError(err?.message || 'We could not calculate the price for this stay. Please try again.');
    } finally {
      setFetchingPreview(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedHotel, searchParams.checkIn, searchParams.checkOut, roomLinesKey, paymentType, promoCode, usePoints]);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  useEffect(() => {
    return () => {
      if (pendingBookingRef.current && !success) {
        cancelBooking(pendingBookingRef.current).catch(() => {});
      }
    };
  }, [success]);

  useEffect(() => {
    if (!selectedHotel) navigate('/');
    window.scrollTo(0, 0);
  }, [selectedHotel, navigate]);

  if (!selectedHotel) return null;

  // Fiscal values from Backend Preview
  const total = preview?.totalAmount || 0;
  // Asked only when ZivoPlus issues the tax invoice (the preview says from what value); when the
  // hotel issues it, the hotel collects the guest's address
  const billingFrom = preview?.billingAddressFrom ?? null;
  const needsBilling = billingFrom != null && total >= billingFrom && !(withCompany && company.gstin.trim());
  const roomPrice = preview?.roomPrice || 0;
  const extraGuestCharges = preview?.extraGuestCharges || 0;
  const extraBedCharges = preview?.extraBedCharges || 0;
  const mealCharges = preview?.mealCharges || 0;
  const rawSubtotal = roomPrice + extraGuestCharges + extraBedCharges + mealCharges;
  const discount = preview?.discountAmount || 0;
  const promotion = preview?.promotion || null;
  const promotionOff = preview?.promotionDiscountAmount || 0;
  const prepaidOff = preview?.prepaidDiscountAmount ?? Math.max(0, discount - promotionOff - (preview?.loyaltyDiscountAmount || 0) - (preview?.memberDiscountAmount || 0));
  const promoStatus = preview?.promoCodeStatus || null;
  const rewards = preview?.loyalty || null;
  const member = preview?.membership || null;
  const pointsOff = preview?.loyaltyDiscountAmount || 0;
  const taxes = preview?.taxAmount || 0;
  const taxPercentage = preview?.taxPercentage;

  // ZivoPlus's service fee (when on): its own charge, paid online with the booking
  const serviceFee = preview?.serviceFee?.amount || 0;
  const grandTotal = total + serviceFee;
  let payableNow = grandTotal;
  if (paymentType === 'PAY_AT_HOTEL') payableNow = 0;
  if (paymentType === 'PARTIAL') payableNow = Math.round(total * (config.partialPaymentPercent / 100) * 100) / 100 + serviceFee;
  const walletUse = useWallet && paymentType !== 'PAY_AT_HOTEL' ? Math.min(walletBalance, payableNow) : 0;
  const payOnline = Math.round((payableNow - walletUse) * 100) / 100;

  const loadRazorpay = () => new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

  const handleCheckout = async (e) => {
    e.preventDefault();
    if (!agreed) {
      setError('Please agree to the Terms & Conditions and Cancellation Policy.');
      return;
    }
    // A lead guest for every room
    const unnamed = stayRooms.findIndex((_, i) => leadGuest(i).trim().length < 2);
    if (unnamed >= 0) {
      setError(multiRoom ? `Enter the lead guest's name for room ${unnamed + 1}.` : 'Enter the guest\'s name.');
      return;
    }
    if (needsBilling && (billing.address.trim().length < 8 || !billing.stateCode)) { setError(`Add your billing address and state: GST needs them on invoices of ₹${Number(billingFrom).toLocaleString('en-IN')} or more.`); return; }
    if (withCompany) {
      if (!company.name.trim()) { setError('Enter the company name for the GST invoice, or untick "Add company / GST details".'); return; }
      if (company.gstin && !GSTIN_RE.test(company.gstin.trim())) { setError('Enter a valid 15-character GSTIN (for example 27ABCDE1234F1Z5).'); return; }
    }
    setLoading(true);
    setError('');
    
    trackEvent('BOOKING_STARTED', { paymentType, hotelId: selectedHotel.id }, selectedHotel.id, selectedHotel.city, allExperiments);
    
    try {
      const bookingPayload = {
        hotelId: selectedHotel.id,
        roomTypeId: roomLines[0].roomTypeId,
        ratePlanId: roomLines[0].ratePlanId,
        guestName: bookerName,
        guestEmail: form.email,
        guestPhone: form.phone,
        checkIn: searchParams.checkIn,
        checkOut: searchParams.checkOut,
        adults: stayTotals.adults,
        children: stayTotals.children,
        extraBeds: 0,
        rooms: roomLines.length,
        // Each room with its lead guest
        roomLines: roomLines.map((r, i) => ({ ...r, guestName: leadGuest(i).trim() })),
        paymentType,
        ...(promoCode && promoStatus?.ok ? { promoCode } : {}),
        ...(rewards?.pointsApplied ? { usePoints: rewards.pointsApplied } : {}),
        ...(walletUse > 0 ? { useWallet: true } : {}),
        ...(needsBilling ? { billingAddress: billing.address.trim(), billingStateCode: billing.stateCode } : {}),
        ...(withCompany && company.name.trim() ? {
          companyName: company.name.trim(),
          ...(company.gstin.trim() ? { companyGstin: company.gstin.trim() } : {}),
          ...(company.address.trim() ? { companyAddress: company.address.trim() } : {}),
        } : {})
      };
      
      const bookingRes = await createBooking(bookingPayload);
      const booking = bookingRes.data;
      const bookingId = booking.id;
      const ref = booking.bookingRef;
      
      pendingBookingRef.current = bookingId;
      if (booking?.expiresAt) setExpiresAt(booking.expiresAt);
      
      // Reserve now, pay later (tentative until paid by its deadline), or fully paid with Zivo Cash
      if (paymentType === 'PAY_AT_HOTEL' || booking.status === 'CONFIRMED') {
        pendingBookingRef.current = null;
        setConfirmedBookingId(bookingId);
        if (paymentType === 'PAY_AT_HOTEL') setReservation(booking);
        setSuccess(true);
        setBookingRef(ref);
        setLoading(false);
        trackEvent('BOOKING_COMPLETED', { bookingId, paymentType }, selectedHotel.id, selectedHotel.city, allExperiments);
        return;
      }

      const sdkLoaded = await loadRazorpay();
      if (!sdkLoaded) {
        throw new Error('Razorpay SDK failed to load.');
      }

      const orderRes = await createPaymentOrder(bookingId);
      const order = orderRes.data;

      const options = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: order.amount,
        currency: order.currency,
        name: 'ZivoPlus',
        description: `Booking ${ref}`,
        order_id: order.id,
        handler: async function (response) {
          try {
            await verifyPaymentApi({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              bookingId
            });
            pendingBookingRef.current = null;
            setConfirmedBookingId(bookingId);
            setSuccess(true);
            setBookingRef(ref);
            trackEvent('BOOKING_COMPLETED', { bookingId, paymentType }, selectedHotel.id, selectedHotel.city, allExperiments);
          } catch (err) {
            setError('Payment verification failed.');
            await cancelBooking(bookingId).catch(() => {});
            pendingBookingRef.current = null;
            setLoading(false);
          }
        },
        prefill: { name: bookingPayload.guestName, email: bookingPayload.guestEmail, contact: bookingPayload.guestPhone },
        theme: { color: '#1a56db' },
        modal: {
          ondismiss: async () => {
            if (pendingBookingRef.current) {
              await cancelBooking(pendingBookingRef.current).catch(() => {});
              pendingBookingRef.current = null;
              setError('Payment cancelled. Reservation released.');
              setLoading(false);
            }
          }
        }
      };

      const paymentObject = new window.Razorpay(options);
      paymentObject.on('payment.failed', async (response) => {
        setError(response.error.description || 'Payment failed.');
        await cancelBooking(bookingId).catch(() => {});
        pendingBookingRef.current = null;
        setLoading(false);
      });
      paymentObject.open();

    } catch (err) {
      // If the booking was created but payment couldn't start (e.g. the payment gateway is down),
      // release it: otherwise it held the room for 30 minutes and each retry made another one
      if (pendingBookingRef.current) {
        await cancelBooking(pendingBookingRef.current).catch(() => {});
        pendingBookingRef.current = null;
      }
      setError(err.message || 'Booking failed.');
      setLoading(false);
    }
  };

  if (success && reservation) {
    const payNow = async () => {
      setPayingNow(true); setError('');
      try {
        const r = await payForBooking(reservation, { name: bookerName, email: form.email, phone: form.phone });
        if (r === 'paid') setReservation(null); // now confirmed: the screen below shows it
      } catch (err) { setError(err.message); }
      finally { setPayingNow(false); }
    };
    return (
      <div className="min-h-screen flex items-center justify-center pt-20 px-4 bg-white">
        <div className="max-w-md w-full text-center">
          <div className="w-24 h-24 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-8 border border-amber-100">
            <Clock className="h-12 w-12 text-amber-600" aria-hidden="true" />
          </div>
          <h2 className="text-3xl font-black text-gray-900 mb-3">Reserved: not confirmed yet</h2>
          <p className="text-gray-600 mb-6 leading-relaxed">
            We&apos;re holding your rooms at <span className="font-bold text-gray-800">{selectedHotel.name}</span>. Pay <span className="font-bold">₹{Math.round(Number(reservation.totalAmount) || 0).toLocaleString('en-IN')}</span> online by <span className="font-bold text-gray-900">{deadlineLabel(reservation.expiresAt)}</span> to confirm. If it isn&apos;t paid by then, the booking is cancelled automatically.
          </p>
          <div className="bg-gray-50 p-6 rounded-3xl mb-6 text-left border border-gray-100">
            <p className="text-xs text-gray-400 uppercase font-black tracking-widest mb-2">Booking Reference</p>
            <p className="text-3xl font-mono font-black text-brand-700">{bookingRef}</p>
            <p className="text-xs text-gray-500 mt-2">We&apos;ve emailed the details to {form.email}, and will remind you before the deadline.</p>
          </div>
          {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
          <button type="button" onClick={payNow} disabled={payingNow}
            className="w-full bg-brand-600 hover:bg-brand-700 text-white font-bold py-4 rounded-2xl mb-3 disabled:opacity-50">
            {payingNow ? 'Opening payment…' : `Pay ₹${Math.round(Number(reservation.totalAmount) || 0).toLocaleString('en-IN')} now`}
          </button>
          <button type="button" onClick={() => { clearBooking(); navigate('/my-bookings'); }}
            className="w-full border-2 border-gray-200 text-gray-700 font-bold py-4 rounded-2xl hover:bg-gray-50">
            Pay later from My Bookings
          </button>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center pt-20 px-4 bg-white">
        <div className="max-w-md w-full text-center">
          <div className="w-24 h-24 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-8 border border-green-100">
            <CheckCircle2 className="h-12 w-12 text-green-500" />
          </div>
          <h2 className="text-4xl font-black text-gray-900 mb-4">Confirmed!</h2>
          <p className="text-gray-500 mb-10 leading-relaxed">Your stay at <span className="font-bold text-gray-800">{selectedHotel.name}</span> is secured. A confirmation email has been sent to <span className="font-medium text-brand-700">{form.email}</span>.</p>
          
          <div className="bg-gray-50 p-8 rounded-3xl mb-10 text-left border border-gray-100 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-brand-500/5 rounded-full -mr-16 -mt-16" />
            <p className="text-xs text-gray-400 uppercase font-black tracking-widest mb-2">Booking Reference</p>
            <p className="text-4xl font-mono font-black text-brand-700">{bookingRef}</p>
          </div>
          
          {confirmedBookingId && (
            <div className="grid grid-cols-2 gap-3 mb-4">
              <button
                onClick={async () => {
                  setVoucherBusy(true);
                  try { await saveVoucher(confirmedBookingId, bookingRef, 'guest'); }
                  catch (err) { setError(err.message || 'Could not download the voucher.'); }
                  finally { setVoucherBusy(false); }
                }}
                disabled={voucherBusy}
                className="flex items-center justify-center gap-2 border-2 border-gray-900 text-gray-900 font-bold py-4 rounded-2xl hover:bg-gray-50 disabled:opacity-50"
              >
                <Download size={18} /> {voucherBusy ? 'Preparing…' : 'Download voucher'}
              </button>
              <button
                onClick={() => { clearBooking(); navigate('/my-bookings'); }}
                className="flex items-center justify-center gap-2 border-2 border-gray-200 text-gray-700 font-bold py-4 rounded-2xl hover:bg-gray-50"
              >
                My Bookings
              </button>
            </div>
          )}
          {error && <p className="text-sm text-red-600 mb-4">{error}</p>}
          <button 
            onClick={() => { clearBooking(); navigate('/'); }}
            className="group relative w-full bg-gray-900 text-white font-bold py-5 rounded-2xl overflow-hidden transition-all hover:scale-[1.02] active:scale-95"
          >
            <span className="relative z-10 flex items-center justify-center gap-2">
              Back to Home <ChevronRight size={18} className="group-hover:translate-x-1 transition-transform" />
            </span>
          </button>
        </div>
      </div>
    );
  }

  const inputCls = 'w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm font-medium text-gray-900 bg-white focus:ring-2 focus:ring-navy-500 focus:border-navy-500 outline-none';
  const labelCls = 'block text-sm font-semibold text-gray-800 mb-1';
  const nightsCount = Math.max(1, Math.round((new Date(searchParams.checkOut) - new Date(searchParams.checkIn)) / 86400000));
  const dayLabel = (d) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const heroPhoto = selectedHotel.media?.[0]?.url || selectedHotel.image;
  const savings = promotionOff + prepaidOff + (member?.hotelDiscount || 0) + (member?.zivoDiscount || 0) + pointsOff;
  const payLabel = fetchingPreview ? 'Calculating…' : paymentType === 'PAY_AT_HOTEL' ? 'Reserve now, pay later' : payOnline <= 0 ? `Pay ₹${Math.round(walletUse).toLocaleString('en-IN')} with Zivo Cash` : `Pay ₹${Math.round(payOnline).toLocaleString('en-IN')} securely${walletUse > 0 ? ` + ₹${Math.round(walletUse).toLocaleString('en-IN')} Zivo Cash` : ''}`;
  const payDisabled = loading || (countdown && countdown.expired) || fetchingPreview || !preview;
  const Line = ({ label, value, tone = 'normal', icon: Icon }) => (
    <div className={`flex justify-between gap-3 text-sm ${tone === 'save' ? 'text-green-700 font-semibold' : tone === 'member' ? 'text-amber-800 font-semibold' : 'text-gray-600'}`}>
      <span className="flex items-center gap-1.5 min-w-0">{Icon && <Icon size={14} className="shrink-0" aria-hidden="true" />}<span className="truncate">{label}</span></span>
      <span className={`tabular-nums shrink-0 ${tone === 'normal' ? 'text-gray-900' : ''}`}>{value}</span>
    </div>
  );
  const Step = ({ n, title, sub, children }) => (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm" aria-labelledby={`step-${n}`}>
      <div className="px-5 md:px-7 py-4 border-b border-gray-100 flex items-center gap-3">
        <span className="w-8 h-8 rounded-full bg-navy-800 text-white flex items-center justify-center text-sm font-bold shrink-0">{n}</span>
        <div><h2 id={`step-${n}`} className="text-lg font-bold text-gray-900">{title}</h2>{sub && <p className="text-xs text-gray-500">{sub}</p>}</div>
      </div>
      <div className="p-5 md:p-7">{children}</div>
    </section>
  );

  return (
    <div className="pt-20 pb-20 bg-gray-50 min-h-screen">
      {loading && (
        <div className="fixed inset-0 z-[100] bg-white/80 backdrop-blur-sm flex flex-col items-center justify-center">
          <div className="w-16 h-16 border-4 border-brand-700 border-t-transparent rounded-full animate-spin mb-4" />
          <p className="text-lg font-bold text-gray-900">Processing your secure booking...</p>
          <p className="text-sm text-gray-500">Please do not refresh or close this window.</p>
        </div>
      )}

      {/* Steps bar */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => {
                const q = new URLSearchParams({ checkin: searchParams.checkIn || '', checkout: searchParams.checkOut || '', ...occParams(stayRooms.map((r) => ({ adults: r.adults, children: r.children || 0 }))) });
                navigate(hotelPath(selectedHotel, q));
              }}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-navy-900"
            >
              <ArrowLeft size={16} /> Change room or meal plan
            </button>
            <h1 className="mt-1 text-2xl md:text-3xl font-bold text-navy-900">Confirm and pay</h1>
          </div>
          <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" aria-label="Booking steps">
            {[['Choose room', true], ['Your details & payment', 'current'], ['Confirmation', false]].map(([label, state], i) => (
              <li key={label} className="flex items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
                <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${state === true ? 'bg-green-700 text-white' : state === 'current' ? 'bg-navy-800 text-white' : 'bg-gray-200 text-gray-600'}`}>{state === true ? '✓' : i + 1}</span>
                <span className={state === 'current' ? 'font-semibold text-gray-900' : 'text-gray-600'}>{label}</span>
                {i < 2 && <span className="w-6 h-px bg-gray-300" aria-hidden="true" />}
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        {previewError && !fetchingPreview && (
          <div role="alert" className="mb-5 p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
            We couldn&apos;t price this stay: {previewError}
          </div>
        )}
        {error && (
          <div role="alert" className="mb-5 flex items-center gap-3 bg-red-50 border border-red-200 text-red-900 p-4 rounded-xl">
            <AlertTriangle className="text-red-500 shrink-0" size={20} />
            <span className="font-semibold text-sm">{error}</span>
          </div>
        )}

        <div className="grid lg:grid-cols-[1fr_400px] gap-6 items-start">
          <div className="space-y-5 min-w-0">
            {/* 1. Guest details */}
            <Step n={1} title="Guest details" sub="The hotel checks you in under this name and contacts you on this number.">
              {user && (
                <div className="grid grid-cols-2 gap-3 mb-5" role="radiogroup" aria-label="Who is travelling?">
                  {[
                    { id: 'self', title: "I'm the guest", desc: 'Use my profile details' },
                    { id: 'other', title: 'Someone else', desc: "Enter the guest's details" },
                  ].map(opt => (
                    <button key={opt.id} type="button" role="radio" aria-checked={travellerType === opt.id}
                      onClick={() => chooseTraveller(opt.id)}
                      className={`text-left p-3.5 rounded-xl border-2 transition-colors ${travellerType === opt.id ? 'border-navy-700 bg-navy-50/60' : 'border-gray-200 hover:border-gray-300'}`}>
                      <p className="font-bold text-gray-900 text-sm">{opt.title}</p>
                      <p className="text-xs text-gray-500">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              )}
              {user && travellerType === 'self' && !form.phone && (
                <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2 mb-4">Your profile has no phone number. Add it below so the hotel can reach you.</p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div><label htmlFor="co-first" className={labelCls}>First name</label>
                  <div className="relative"><User className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} aria-hidden="true" />
                    <input id="co-first" required type="text" name="firstName" value={form.firstName} onChange={handleForm} autoComplete="given-name" className={`${inputCls} pl-9`} /></div></div>
                <div><label htmlFor="co-last" className={labelCls}>Last name</label>
                  <input id="co-last" required type="text" name="lastName" value={form.lastName} onChange={handleForm} autoComplete="family-name" className={inputCls} /></div>
                <div><label htmlFor="co-email" className={labelCls}>Email <span className="font-normal text-gray-500">(voucher goes here)</span></label>
                  <div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} aria-hidden="true" />
                    <input id="co-email" required type="email" name="email" value={form.email} onChange={handleForm} autoComplete="email" className={`${inputCls} pl-9`} /></div></div>
                <div><label htmlFor="co-phone" className={labelCls}>Mobile number</label>
                  <div className="relative"><Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} aria-hidden="true" />
                    <input id="co-phone" required type="tel" name="phone" value={form.phone} onChange={handleForm} autoComplete="tel" className={`${inputCls} pl-9`} /></div></div>
              </div>

              {/* Several rooms: the lead guest of each (the hotel checks each room in under this name) */}
              {multiRoom && (
                <fieldset className="mt-6">
                  <legend className="text-sm font-bold text-gray-900">Lead guest for each room</legend>
                  <p className="text-xs text-gray-500 mt-0.5 mb-3">The hotel checks each room in under this name; the lead guest must be 18 or older.</p>
                  <div className="space-y-3">
                    {stayRooms.map((r, i) => (
                      <div key={i} className="grid grid-cols-1 md:grid-cols-[11rem_1fr] gap-2 md:items-center">
                        <label htmlFor={`room-guest-${i}`} className="text-sm">
                          <span className="font-bold text-gray-900">Room {i + 1}</span>
                          <span className="block text-xs text-gray-500">{r.roomType?.name} · {roomGuestsLabel(r)}</span>
                        </label>
                        <input id={`room-guest-${i}`} type="text" required value={leadGuest(i)} onChange={(e) => setLeadGuest(i, e.target.value)}
                          placeholder="Lead guest's full name" autoComplete="off" maxLength={120} className={inputCls} />
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}

              {/* Optional: GST invoice in a company's name */}
              <div className="mt-6 rounded-xl border border-gray-200 p-4">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input type="checkbox" checked={withCompany} onChange={e => setWithCompany(e.target.checked)} className="w-4 h-4 accent-navy-700" />
                  <span className="text-sm font-semibold text-gray-800 flex items-center gap-2"><Briefcase size={16} className="text-gray-500" /> GST invoice in a company&apos;s name <span className="font-normal text-gray-500">(optional)</span></span>
                </label>
                {withCompany && (
                  <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div><label htmlFor="co-cname" className={labelCls}>Company name</label><input id="co-cname" type="text" name="name" value={company.name} onChange={handleCompany} className={inputCls} /></div>
                    <div><label htmlFor="co-gstin" className={labelCls}>GSTIN</label><input id="co-gstin" type="text" name="gstin" value={company.gstin} onChange={handleCompany} maxLength={15} className={`${inputCls} uppercase`} placeholder="15 characters" /></div>
                    <div className="md:col-span-2"><label htmlFor="co-caddr" className={labelCls}>Company address (as registered for GST)</label><input id="co-caddr" type="text" name="address" value={company.address} onChange={handleCompany} className={inputCls} /></div>
                    <p className="md:col-span-2 text-xs text-gray-500">The property issues the tax invoice in this company&apos;s name and GSTIN.</p>
                  </div>
                )}
              </div>
              {needsBilling && (
                <fieldset className="mt-5">
                  <legend className="text-sm font-bold text-gray-800">Billing address <span className="font-normal text-gray-500">(GST needs it on invoices of ₹{Number(billingFrom).toLocaleString('en-IN')} or more)</span></legend>
                  <div className="mt-2 grid grid-cols-1 md:grid-cols-[1fr_220px] gap-4">
                    <input type="text" aria-label="Billing address" value={billing.address} onChange={(e) => setBilling({ ...billing, address: e.target.value })} placeholder="House / flat, street, city, PIN code" maxLength={300} autoComplete="street-address" className={inputCls} />
                    <select aria-label="State" value={billing.stateCode} onChange={(e) => setBilling({ ...billing, stateCode: e.target.value })} className={inputCls}>
                      <option value="">State</option>
                      {GST_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                    </select>
                  </div>
                </fieldset>
              )}
            </Step>

            {/* 2. How to pay */}
            <Step n={2} title="How would you like to pay?" sub="Prices include GST. You see the exact amount before paying.">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3" role="radiogroup" aria-label="Payment option">
                {[
                  { id: 'PREPAID', label: 'Pay now', desc: `Lowest price: ${config.prepaidDiscountPercent}% off`, icon: <CreditCard size={18} />, tag: `Save ${config.prepaidDiscountPercent}%` },
                  { id: 'PARTIAL', label: `Pay ${config.partialPaymentPercent}% now`, desc: 'Rest at the hotel', icon: <PieChart size={18} /> },
                  ...(config.payLater?.enabled === false ? [] : [{ id: 'PAY_AT_HOTEL', label: 'Reserve now, pay later', desc: payLaterBy ? `Pay online by ${deadlineLabel(payLaterBy)}, or the booking is cancelled` : 'Not available: check-in is too close', icon: <Building size={18} />, disabled: !payLaterBy }])
                ].map((opt) => {
                  const on = paymentType === opt.id;
                  return (
                    <button type="button" role="radio" aria-checked={on} key={opt.id} disabled={opt.disabled} onClick={() => setPaymentType(opt.id)}
                      className={`relative text-left p-4 rounded-xl border-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${on ? 'border-navy-700 bg-navy-50/60' : 'border-gray-200 hover:border-gray-300 bg-white'}`}>
                      {opt.tag && <span className="absolute -top-2.5 right-3 bg-green-700 text-white text-xs font-bold px-2 py-0.5 rounded-full">{opt.tag}</span>}
                      <span className="flex items-center gap-2">
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${on ? 'bg-navy-800 text-white' : 'bg-gray-100 text-gray-500'}`}>{opt.icon}</span>
                        <span className="font-bold text-gray-900 text-sm leading-tight">{opt.label}</span>
                      </span>
                      <span className="block mt-2 text-xs text-gray-600">{opt.desc}</span>
                      {on && preview && !fetchingPreview && (
                        <span className="block mt-2 pt-2 border-t border-navy-100 text-sm text-gray-900 tabular-nums">
                          <strong>₹{Math.round(payableNow).toLocaleString('en-IN')}</strong> now
                          {grandTotal - payableNow > 0 && <span className="block text-xs text-gray-600">₹{Math.round(grandTotal - payableNow).toLocaleString('en-IN')} {opt.id === 'PAY_AT_HOTEL' ? `online by ${payLaterBy ? deadlineLabel(payLaterBy) : 'the deadline'}` : 'at the hotel'}</span>}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </Step>

            {/* 3. Offers, points and Zivo Cash */}
            <Step n={3} title="Offers, points and Zivo Cash" sub="Everything you can use on this booking.">
              <div className="space-y-4">
                <div>
                  <p className={labelCls}>Promo code</p>
                  {promoCode && promoStatus?.ok ? (
                    <div className="flex items-center justify-between rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm">
                      <span className="font-semibold text-green-800 flex items-center gap-1.5"><Tag size={15} /> {promoCode} applied</span>
                      <button type="button" onClick={() => { setPromoCode(''); setPromoInput(''); }} className="font-semibold text-gray-600 hover:text-red-700">Remove</button>
                    </div>
                  ) : (
                    <form onSubmit={(e) => { e.preventDefault(); setPromoCode(promoInput.trim().toUpperCase()); }} className="flex gap-2 max-w-md">
                      <input aria-label="Promo code" value={promoInput} onChange={(e) => setPromoInput(e.target.value.toUpperCase())} placeholder="Enter a code" className={`${inputCls} uppercase font-mono`} />
                      <button type="submit" disabled={!promoInput.trim() || fetchingPreview} className="px-4 py-2 rounded-lg text-sm font-bold bg-navy-800 text-white disabled:opacity-40">Apply</button>
                    </form>
                  )}
                  {promoCode && promoStatus && !promoStatus.ok && <p role="alert" className="text-xs text-red-600 mt-1">{promoStatus.message}</p>}
                  {promotionOff > 0 && promotion && !promoCode && <p className="text-xs text-green-700 mt-1 font-semibold">Offer applied automatically: {promotion.name}</p>}
                </div>

                {rewards ? (
                  <div className="rounded-xl border border-gray-200 p-4 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-bold text-gray-900 flex items-center gap-1.5"><Award size={16} className="text-brand-600" /> Zivo Rewards · {rewards.tier?.name}</span>
                      <span className="text-gray-500 text-xs">{rewards.available.toLocaleString('en-IN')} points available</span>
                    </div>
                    {rewards.maxPoints > 0 ? (
                      <>
                        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                          <input type="checkbox" className="rounded border-gray-300" checked={usePoints > 0} onChange={(e) => setUsePoints(e.target.checked ? rewards.maxPoints : 0)} />
                          Use my points (up to {rewards.maxPoints.toLocaleString('en-IN')} = ₹{Math.round(rewards.maxPoints * rewards.pointValue).toLocaleString('en-IN')})
                        </label>
                        {usePoints > 0 && (
                          <div className="flex items-center gap-2">
                            <input type="range" aria-label="Points to use" min={rewards.minRedeemPoints} max={rewards.maxPoints} step={1} value={Math.min(usePoints, rewards.maxPoints)} onChange={(e) => setUsePoints(Number(e.target.value))} className="flex-1 accent-brand-600" />
                            <span className="text-xs font-bold text-gray-700 w-20 text-right">{Math.min(usePoints, rewards.maxPoints).toLocaleString('en-IN')} pts</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-gray-500">{rewards.available > 0 ? `Use points from ${rewards.minRedeemPoints} points (up to ${rewards.maxRedeemPercent}% of the room price).` : 'Points from your stays can be used on future bookings.'}</p>
                    )}
                    {rewards.reason && <p role="alert" className="text-xs text-red-600">{rewards.reason}</p>}
                    {rewards.earn > 0 && <p className="text-xs text-green-700 font-semibold">You&apos;ll earn {rewards.earn.toLocaleString('en-IN')} points after this stay</p>}
                  </div>
                ) : !user && (
                  <p className="text-sm text-gray-600 rounded-xl bg-gray-50 p-3"><Award size={15} className="inline text-brand-600 mr-1 -mt-0.5" /> <a href="/login" className="font-semibold text-navy-800 underline">Sign in</a> to earn Zivo Rewards points and get member prices.</p>
                )}

                {walletBalance > 0 && paymentType !== 'PAY_AT_HOTEL' && (
                  <label className="flex items-start gap-2 rounded-xl border border-gray-200 p-4 cursor-pointer">
                    <input type="checkbox" className="mt-0.5 rounded border-gray-300" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
                    <span className="text-sm text-gray-700 flex-1">
                      <span className="font-bold text-gray-900 flex items-center gap-1.5"><Wallet size={15} className="text-brand-600" /> Pay with Zivo Cash</span>
                      <span className="text-xs text-gray-500">₹{walletBalance.toLocaleString('en-IN')} available{useWallet ? ` · ₹${walletUse.toLocaleString('en-IN')} will be used` : ''}</span>
                    </span>
                  </label>
                )}

                {member && !member.isPaid && (
                  <a href="/membership" className="block text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                    <Crown size={15} className="inline mr-1 -mt-0.5" />Extra savings, 2× points and longer free cancellation with Zivo Prime →
                  </a>
                )}
              </div>
            </Step>

            {/* Consent and pay */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 md:p-7 space-y-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="mt-0.5 w-4 h-4 accent-navy-700" />
                <span className="text-sm text-gray-600 leading-relaxed">
                  I agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-navy-800 font-semibold underline">Terms of Service</a>, <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-navy-800 font-semibold underline">Privacy Policy</a> and the <a href="/help#cancellations" target="_blank" rel="noopener noreferrer" className="text-navy-800 font-semibold underline">cancellation rules</a> for this booking, and confirm that {multiRoom ? 'the lead guest of each room is' : 'the guest checking in is'} 18 or older (guests aged 13–17 stay only with an adult).
                </span>
              </label>
              <button onClick={handleCheckout} disabled={payDisabled}
                className="w-full bg-brand-600 hover:bg-brand-700 text-white font-bold py-4 rounded-xl shadow-lg shadow-brand-500/20 transition-colors text-lg disabled:opacity-50 inline-flex items-center justify-center gap-2">
                <Lock size={18} aria-hidden="true" /> {payLabel}
              </button>
              <p className="text-xs text-gray-500 flex items-center justify-center gap-1.5"><ShieldCheck size={14} className="text-green-700" /> Payments are processed securely by Razorpay. ZivoPlus never stores your card details.</p>
            </div>
          </div>

          {/* Booking summary */}
          <aside className="order-first lg:order-none lg:sticky lg:top-24" aria-label="Booking summary">
            <div className="bg-white rounded-2xl border border-gray-200 shadow-lg shadow-gray-200/60 overflow-hidden">
              <div className="relative h-36 bg-navy-900">
                {heroPhoto && <img src={getImageUrl(heroPhoto, 800)} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="absolute inset-0 w-full h-full object-cover opacity-60" />}
                <div className="absolute inset-0 bg-gradient-to-t from-navy-950 via-navy-950/40 to-transparent" />
                {countdown && (
                  <span className={`absolute top-3 right-3 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${countdown.expired ? 'bg-red-600 text-white' : 'bg-white/90 text-navy-900'}`}>
                    <Clock size={13} aria-hidden="true" /> {countdown.expired ? 'Price hold ended' : `Held for ${countdown.display}`}
                  </span>
                )}
                <div className="absolute bottom-3 left-4 right-4 text-white">
                  <p className="text-lg font-bold leading-tight truncate">{selectedHotel.name}</p>
                  <p className="text-sm text-white/80 flex items-center gap-1"><Building size={13} aria-hidden="true" /> {selectedHotel.city}</p>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <div className="grid grid-cols-2 rounded-xl border border-gray-200 divide-x divide-gray-200">
                  <div className="p-3"><p className="text-xs font-semibold text-gray-500 flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" /> Check-in</p><p className="font-bold text-gray-900 text-sm mt-0.5">{dayLabel(searchParams.checkIn)}</p></div>
                  <div className="p-3"><p className="text-xs font-semibold text-gray-500 flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" /> Check-out</p><p className="font-bold text-gray-900 text-sm mt-0.5">{dayLabel(searchParams.checkOut)}</p></div>
                </div>
                <p className="text-sm text-gray-700 flex items-center gap-2"><Users size={15} className="text-gray-400" aria-hidden="true" /> {nightsCount} night{nightsCount === 1 ? '' : 's'} · {stayRooms.length} room{stayRooms.length > 1 ? 's' : ''} · {stayTotals.adults + stayTotals.children} guest{stayTotals.adults + stayTotals.children === 1 ? '' : 's'}</p>
                <ul className="space-y-2.5">
                  {stayRooms.map((r, i) => (
                    <li key={i} className="flex items-start gap-3">
                      <span className="w-8 h-8 bg-navy-50 rounded-lg flex items-center justify-center text-navy-800 shrink-0"><BedDouble size={16} aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-gray-900">{multiRoom && <span className="text-gray-500">Room {i + 1}: </span>}{r.roomType?.name}</span>
                        <span className="block text-xs text-gray-500">{r.ratePlan?.name} · {roomGuestsLabel(r)}</span>
                      </span>
                      {multiRoom && preview?.roomsBreakdown?.[i] && <span className="text-sm font-semibold text-gray-900 tabular-nums">₹{Number(preview.roomsBreakdown[i].subtotal).toLocaleString('en-IN')}</span>}
                    </li>
                  ))}
                </ul>

                <div className="pt-4 border-t border-dashed border-gray-200 space-y-2">
                  <Line label={`Room${stayRooms.length > 1 ? 's' : ''} · ${nightsCount} night${nightsCount === 1 ? '' : 's'}`} value={`₹${roomPrice.toLocaleString('en-IN')}`} />
                  {extraGuestCharges > 0 && <Line label="Extra guests" value={`₹${extraGuestCharges.toLocaleString('en-IN')}`} />}
                  {extraBedCharges > 0 && <Line label="Extra beds" value={`₹${extraBedCharges.toLocaleString('en-IN')}`} />}
                  {mealCharges > 0 && <Line label="Meals" value={`₹${mealCharges.toLocaleString('en-IN')}`} />}
                  {promotionOff > 0 && promotion && <Line tone="save" icon={Tag} label={`${promotion.name}${promotion.code ? ` (${promotion.code})` : ''}`} value={`−₹${promotionOff.toLocaleString('en-IN')}`} />}
                  {prepaidOff > 0 && <Line tone="save" icon={ShieldCheck} label="Pay-now saving" value={`−₹${prepaidOff.toLocaleString('en-IN')}`} />}
                  {member?.hotelDiscount > 0 && <Line tone="member" icon={Crown} label={`Member price (${member.hotelMemberPercent}%)`} value={`−₹${member.hotelDiscount.toLocaleString('en-IN')}`} />}
                  {member?.zivoDiscount > 0 && <Line tone="member" icon={Crown} label={`${member.plan} extra`} value={`−₹${member.zivoDiscount.toLocaleString('en-IN')}`} />}
                  {pointsOff > 0 && <Line tone="save" icon={Award} label={`Zivo Rewards (${rewards.pointsApplied.toLocaleString('en-IN')} pts)`} value={`−₹${pointsOff.toLocaleString('en-IN')}`} />}
                  <Line label={`GST${preview?.taxBreakdown?.length > 1 ? ` (${preview.taxBreakdown.map((t) => `${t.percentage}%`).join(' + ')})` : taxPercentage != null ? ` (${taxPercentage}%)` : ''}`} value={`₹${taxes.toLocaleString('en-IN')}`} />
                  {serviceFee > 0 && <Line label={`ZivoPlus service fee (incl. ${preview.serviceFee.gstPct}% GST)`} value={`₹${serviceFee.toLocaleString('en-IN')}`} />}
                  {member?.isPaid && member.freeCancelExtraHours > 0 && <p className="text-xs text-amber-800">{member.plan}: free cancellation {member.freeCancelExtraHours} hours longer than the hotel&apos;s policy{member.prioritySupport ? ' · priority support' : ''}</p>}
                </div>

                <div className="pt-4 border-t border-gray-200">
                  <div className="flex justify-between items-baseline">
                    <span className="text-base font-bold text-gray-900">Total</span>
                    <span className="text-2xl font-black text-navy-900 tabular-nums">₹{grandTotal.toLocaleString('en-IN')}</span>
                  </div>
                  {savings > 0 && <p className="text-right text-xs font-semibold text-green-700">You save ₹{Math.round(savings).toLocaleString('en-IN')}</p>}
                  {paymentType !== 'PREPAID' && preview && (
                    <div className="mt-3 rounded-xl bg-navy-50 p-3 text-sm space-y-1">
                      <div className="flex justify-between"><span className="text-gray-700">Pay now</span><span className="font-bold text-gray-900 tabular-nums">₹{Math.round(payableNow).toLocaleString('en-IN')}</span></div>
                      <div className="flex justify-between text-gray-600"><span>{paymentType === 'PAY_AT_HOTEL' ? `Pay online by ${payLaterBy ? deadlineLabel(payLaterBy) : 'the deadline'}` : 'Pay at the hotel'}</span><span className="tabular-nums">₹{Math.round(grandTotal - payableNow).toLocaleString('en-IN')}</span></div>
                    </div>
                  )}
                  <button onClick={handleCheckout} disabled={payDisabled}
                    className="hidden lg:inline-flex mt-4 w-full items-center justify-center gap-2 bg-brand-600 hover:bg-brand-700 text-white font-bold py-3.5 rounded-xl transition-colors disabled:opacity-50">
                    <Lock size={16} aria-hidden="true" /> {payLabel}
                  </button>
                  {!agreed && <p className="hidden lg:block mt-2 text-xs text-gray-500 text-center">Tick the terms box on the left first.</p>}
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};

export default Checkout;
