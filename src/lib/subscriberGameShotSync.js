// تزامن تسجيل التصويبات مع شاشة الاشتراك.
//
// كل تصويبة تُسجَّل على السيرفر لحظة إطلاقها، والنتيجة اللي تُحفظ للمشترك
// هي اللي على السيرفر. فلو العميل اشترك قبل ما آخر تصويبة توصل، كانت
// النسبة اللي يشوفها تطلع أعلى من اللي تُحفظ له. هنا:
// - whenIdle() ما بترجعش قبل ما كل التصويبات المسجلة تخلص (نجحت أو فشلت)،
//   فالشاشة تقدر تستنى النتيجة المؤكدة قبل ما تعرض الخصم.
// - لو تسجيل تصويبة فشل، الحالة بتبقى failed وبيرجع تفصيل المحاولة عشان
//   زر «إعادة المحاولة» يبعتها تاني بدل ما النتيجة تنقص في صمت.

export function createShotRecorder(post, { onStateChange = () => {} } = {}) {
  let nextIndex = 0;
  let pending = 0;
  let failure = null;
  let queue = Promise.resolve();
  const waiters = [];

  const state = () => (failure ? "failed" : pending > 0 ? "saving" : "idle");
  const notify = () => onStateChange(state());
  const settle = () => {
    notify();
    if (pending === 0) waiters.splice(0).forEach((resolve) => resolve(state()));
  };

  const send = (index, x, y) => {
    failure = null;
    pending += 1;
    notify();
    queue = queue.then(async () => {
      let ok = false;
      try {
        ok = await post({ index, x, y });
      } catch {
        ok = false;
      }
      pending -= 1;
      if (!ok) failure = { index, x, y };
      settle();
      return ok;
    });
    return queue;
  };

  return {
    /** تسجيل تصويبة جديدة (الترتيب بيتحسب هنا، مش من الشاشة). */
    record(x, y) {
      const index = nextIndex;
      nextIndex += 1;
      return send(index, x, y);
    },
    /** إعادة إرسال التصويبة اللي فشلت. */
    retry() {
      return failure ? send(failure.index, failure.x, failure.y) : Promise.resolve(true);
    },
    /** بتنتهي لما مفيش تصويبة لسه بتتسجل، وبترجع الحالة النهائية. */
    whenIdle() {
      return pending === 0 ? Promise.resolve(state()) : new Promise((resolve) => waiters.push(resolve));
    },
    state,
    failure: () => failure,
  };
}
