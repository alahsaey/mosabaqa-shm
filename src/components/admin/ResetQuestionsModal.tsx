import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, ShieldAlert, Trash2, X } from 'lucide-react';

interface ResetQuestionsModalProps {
  isOpen: boolean;
  mode: 'category' | 'all';
  categoryName?: string;
  questionCount: number;
  categoryCount?: number;
  busy: boolean;
  progressText?: string | null;
  errorText?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ResetQuestionsModal: React.FC<ResetQuestionsModalProps> = ({
  isOpen,
  mode,
  categoryName,
  questionCount,
  categoryCount,
  busy,
  progressText,
  errorText,
  onCancel,
  onConfirm,
}) => {
  const [confirmInput, setConfirmInput] = useState('');
  const [countdown, setCountdown] = useState(3);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmInput('');
    setCountdown(3);

    const timer = window.setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isOpen, mode, categoryName]);

  if (!isOpen) return null;

  const isTypedConfirmed = confirmInput.trim() === 'تأكيد';
  const isUnlocked = !busy && (isTypedConfirmed || countdown === 0);

  return (
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/85 text-right"
      dir="rtl"
    >
      <div className="w-[94vw] max-w-lg max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-rose-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-rose-950 text-white flex items-center justify-between gap-2 border-b border-rose-800/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0" />
            <h3 className="font-display font-extrabold text-base sm:text-lg truncate">
              {mode === 'all' ? 'تأكيد حذف وتصفير كامل الأسئلة ⚠️' : 'تأكيد تصفير أسئلة القسم 🗑️'}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-rose-950 leading-relaxed">
                {mode === 'all' ? (
                  <>
                    <div className="font-extrabold text-sm text-rose-900">
                      سيتم حذف وتصفير <span className="font-mono underline">{questionCount}</span> سؤالاً نهائياً
                      {typeof categoryCount === 'number' ? ` عبر ${categoryCount} أقسام` : ''}!
                    </div>
                    <p className="text-rose-800">
                      يشمل هذا الإجراء حذف جميع الأسئلة من قاعدة البيانات (Firestore) والتخزين المحلي، وتصفير سجل الأسئلة المستهلكة (<span className="font-mono">consumedIds / played_history</span>)، وإعادة عدّاد الأسئلة المعتمدة إلى <span className="font-mono font-bold">0</span> مع الحفاظ على الأقسام وإعدادات المسابقة.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="font-extrabold text-sm text-rose-900">
                      سيتم حذف <span className="font-mono underline">{questionCount}</span> سؤالاً نهائياً من قسم «{categoryName}»!
                    </div>
                    <p className="text-rose-800">
                      سيتم مسح جميع أسئلة هذا القسم فقط من قاعدة البيانات والتخزين المحلي وتنظيف سجل الأسئلة المستهلكة الخاصة بها، مع الإبقاء على القسم وصورته ووصفه كما هو ليكون جاهزاً للتوليد الجديد فوراً.
                    </p>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Safeguard Input + Countdown */}
          <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-2.5">
            <label className="text-xs font-extrabold text-[#0B192C] block">
              للتأكيد الفوري اكتب كلمة <span className="text-rose-700 font-black">«تأكيد»</span> أو انتظر انتهاء العدّ التنازلي:
            </label>
            <input
              type="text"
              value={confirmInput}
              disabled={busy}
              onChange={(e) => setConfirmInput(e.target.value)}
              placeholder='اكتب كلمة: تأكيد'
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DFD1] text-xs font-bold text-[#0B192C] focus:outline-none focus:border-rose-500"
            />
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className={isUnlocked ? 'text-emerald-700' : 'text-slate-500'}>
                {isTypedConfirmed
                  ? 'تم التحقق من كلمة «تأكيد» — يمكنك المتابعة الآن.'
                  : countdown > 0
                    ? `تفعيل الحماية التلقائي خلال ${countdown} ثوانٍ...`
                    : 'انتهى وقت الانتظار — زر التصفير النهائي متاح الآن.'}
              </span>
              {!isTypedConfirmed && countdown > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-mono tabular-nums">
                  {countdown}s
                </span>
              )}
            </div>
          </div>

          {busy && (() => {
            const match = (progressText || '').match(/(\d+)\s*\/\s*(\d+)/);
            const currentNum = match ? Number(match[1]) : 0;
            const totalNum = match ? Number(match[2]) : 0;
            const pct = totalNum > 0 ? Math.min(100, Math.round((currentNum / totalNum) * 100)) : 0;
            return (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-[#0B192C] text-xs font-bold space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[#9B7729] shrink-0" />
                    <span className="tabular-nums">{progressText || 'جاري تصفير الأسئلة...'}</span>
                  </div>
                  {totalNum > 0 && (
                    <span className="font-mono text-[11px] font-extrabold text-[#9B7729] tabular-nums">
                      {pct}%
                    </span>
                  )}
                </div>
                {totalNum > 0 && (
                  <div className="h-2 rounded-full bg-white border border-amber-200 overflow-hidden">
                    <div
                      className="h-full bg-[#C9A24D] transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {errorText && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorText}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex flex-wrap justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl border border-[#E6DFD1] bg-white text-xs font-bold text-slate-700 disabled:opacity-45 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={!isUnlocked}
            onClick={onConfirm}
            className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span>
              {busy
                ? 'جاري تصفير الأسئلة...'
                : !isUnlocked
                  ? `انتظر ${countdown} ثوانٍ أو اكتب «تأكيد»`
                  : mode === 'all'
                    ? 'تأكيد تصفير كامل الأسئلة نهائياً'
                    : 'تأكيد تصفير أسئلة القسم'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default ResetQuestionsModal;
