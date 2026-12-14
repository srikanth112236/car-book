import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';

interface CustomerOnboardingWizardModalProps {
  open: boolean;
  onClose: () => void;
}

export function CustomerOnboardingWizardModal({ open, onClose }: CustomerOnboardingWizardModalProps) {
  const [slide, setSlide] = useState(1);
  const totalSlides = 5;

  const handleNext = () => {
    if (slide < totalSlides) {
      setSlide(slide + 1);
    } else {
      onClose();
    }
  };

  const handlePrev = () => {
    if (slide > 1) {
      setSlide(slide - 1);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Welcome Guide" wide={true}>
      <div className="space-y-5 bg-white text-slate-900">
        {/* Step Indicator Header Badge */}
        <div className="flex items-center justify-between bg-slate-50 px-4 py-2.5 rounded-xl border border-slate-200/80 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-700">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-teal-600 text-white font-extrabold text-[11px]">
              {slide}
            </span>
            <span>
              {slide === 1 && 'Welcome & Overview'}
              {slide === 2 && 'Easy Booking & Driver Info'}
              {slide === 3 && 'Flexible Car Rentals'}
              {slide === 4 && 'Rewards & 24/7 Support'}
              {slide === 5 && 'Ready to Travel'}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-teal-700 uppercase tracking-wider">
            Step {slide} of {totalSlides}
          </span>
        </div>

        {/* Slide 1: Platform Overview & How it Helps */}
        {slide === 1 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <div className="text-center space-y-2 bg-gradient-to-r from-teal-50 via-emerald-50 to-amber-50 p-5 rounded-2xl border border-teal-100/80">
              <span className="text-3xl">🚗✨</span>
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Welcome to Your Car Rental Hub
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                Everything you need to book cars, track your rides, and enjoy smooth, hassle-free travel.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">📱</div>
                <h4 className="font-bold text-xs text-slate-900">Easy Trip Updates</h4>
                <p className="text-[11px] text-slate-500 leading-normal">See where your car is and get clear, instant updates about your driver and trip status.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">📝</div>
                <h4 className="font-bold text-xs text-slate-900">Simple Online Paperwork</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Approve rental agreements online in seconds from your mobile phone—no printing required.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">💳</div>
                <h4 className="font-bold text-xs text-slate-900">Clear & Honest Billing</h4>
                <p className="text-[11px] text-slate-500 leading-normal">View exact trip costs, download receipts, and check deposit returns with total transparency.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🎁</div>
                <h4 className="font-bold text-xs text-slate-900">Earn Points & Savings</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Collect reward points on every trip and save money on your upcoming car bookings.</p>
              </div>
            </div>
          </div>
        )}

        {/* Slide 2: Booking & Trip Convenience */}
        {slide === 2 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <div className="text-center space-y-2 bg-teal-50 p-5 rounded-2xl border border-teal-100">
              <span className="text-3xl">🚘</span>
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Book Rides & Travel Comfortably
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                Quick fare estimates, polite professional drivers, and complete peace of mind on every journey.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">⚡</div>
                <h4 className="font-bold text-xs text-slate-900">Instant Fare Estimates</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Calculate trip prices upfront for local hourly rides, outstation travel, or airport drops.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">👨‍✈️</div>
                <h4 className="font-bold text-xs text-slate-900">Driver Contact Details</h4>
                <p className="text-[11px] text-slate-500 leading-normal">View your assigned driver's name and call or message them directly whenever you need.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">📹</div>
                <h4 className="font-bold text-xs text-slate-900">Car Inspection Records</h4>
                <p className="text-[11px] text-slate-500 leading-normal">See clear photo and video checks of your car before pickup for complete reassurance.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-teal-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🎟️</div>
                <h4 className="font-bold text-xs text-slate-900">Quick Digital Pass</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Show your mobile trip pass code for fast, friendly check-in when picking up your car.</p>
              </div>
            </div>
          </div>
        )}

        {/* Slide 3: Flexible Car Subscriptions */}
        {slide === 3 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <div className="text-center space-y-2 bg-emerald-50 p-5 rounded-2xl border border-emerald-100">
              <span className="text-3xl">🔑</span>
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Drive a Car Without Buying One
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                Choose weekly or monthly car rentals with easy online forms and helpful renewal reminders.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🚗</div>
                <h4 className="font-bold text-xs text-slate-900">Flexible Monthly Rentals</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Drive hatchbacks, sedans, or SUVs for weeks or months without buying a car.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">✍️</div>
                <h4 className="font-bold text-xs text-slate-900">Easy Screen Sign-Off</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Approve rental agreements using your finger or mouse right on your phone or laptop.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🧾</div>
                <h4 className="font-bold text-xs text-slate-900">Downloadable Receipts</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Save clean digital bills and payment receipts anytime for your records.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🔔</div>
                <h4 className="font-bold text-xs text-slate-900">Friendly Reminders</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Receive polite reminders before your rental period ends or when payments are due.</p>
              </div>
            </div>
          </div>
        )}

        {/* Slide 4: Rewards & 24/7 Support */}
        {slide === 4 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <div className="text-center space-y-2 bg-amber-50 p-5 rounded-2xl border border-amber-100">
              <span className="text-3xl">🏆</span>
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Earn Rewards & Get Help Anytime
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                Enjoy special discounts, invite friends to earn credits, and get round-the-clock assistance.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-amber-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🎖️</div>
                <h4 className="font-bold text-xs text-slate-900">Member Discount Perks</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Collect points every time you travel and exchange them for money-saving vouchers.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-amber-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🤝</div>
                <h4 className="font-bold text-xs text-slate-900">Invite Friends & Save</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Share your invite code with friends so you both get bonus rental discounts.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-amber-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🏷️</div>
                <h4 className="font-bold text-xs text-slate-900">Special Offers & Coupons</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Enjoy seasonal holiday discounts and exclusive promo deals updated regularly.</p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white hover:border-amber-300 transition-all shadow-xs space-y-1">
                <div className="text-xl">🎧</div>
                <h4 className="font-bold text-xs text-slate-900">24/7 Friendly Support</h4>
                <p className="text-[11px] text-slate-500 leading-normal">Have a question or need to change a booking? Our team is available 24/7 to assist you.</p>
              </div>
            </div>
          </div>
        )}

        {/* Slide 5: Ready to Travel */}
        {slide === 5 && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <div className="text-center space-y-2 bg-gradient-to-r from-emerald-50 via-teal-50 to-teal-100 p-6 rounded-2xl border border-emerald-200">
              <span className="text-4xl">🎉🚀</span>
              <h3 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                You're Ready to Roll! Enjoy Your Journey
              </h3>
              <p className="text-xs sm:text-sm text-slate-700 max-w-xl mx-auto leading-relaxed font-medium">
                Your personal portal is ready. Start exploring your trips, rewards, and rental options today.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 flex items-center gap-3.5">
                <span className="text-2xl">🔒</span>
                <div>
                  <h4 className="font-bold text-xs text-slate-900">Safe & Confidential</h4>
                  <p className="text-[11px] text-slate-600">Your personal details and booking history are private and secure.</p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-teal-200 bg-teal-50/40 flex items-center gap-3.5">
                <span className="text-2xl">⚡</span>
                <div>
                  <h4 className="font-bold text-xs text-slate-900">Instant Live Status</h4>
                  <p className="text-[11px] text-slate-600">Receive live updates when your driver arrives or when bills are ready.</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Footer Controls: Step Dots & Action Buttons */}
        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          {/* Slide Indicator Dots */}
          <div className="flex items-center gap-1.5">
            {Array.from({ length: totalSlides }).map((_, idx) => {
              const num = idx + 1;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => setSlide(num)}
                  aria-label={`Go to step ${num}`}
                  // 24px hit area (WCAG 2.5.8); the visual dot stays small inside.
                  className="flex h-6 min-w-6 items-center justify-center"
                >
                  <span
                    className={`block h-2.5 rounded-full transition-all ${
                      slide === num ? 'w-8 bg-teal-600' : 'w-2.5 bg-slate-200 hover:bg-slate-300'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {slide > 1 && (
              <Button type="button" variant="secondary" size="sm" onClick={handlePrev} className="font-semibold text-xs px-3.5">
                ← Previous
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              onClick={handleNext}
              className={`${
                slide === totalSlides
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-5 py-2 rounded-xl shadow-md'
                  : 'bg-teal-600 hover:bg-teal-700 text-white font-bold px-4'
              }`}
            >
              {slide === totalSlides ? '🚀 Explore My Dashboard' : 'Next Step →'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
