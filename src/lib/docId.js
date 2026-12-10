// معرّف مستند Firestore آمن للاستخدام في مسار REST.
//
// المعرّف بيدخل في مسار المستند، فشرطة "/" فيه تفتح مستندًا في مسار
// آخر (كولكشن تانية أو مستند جوّه مستند)، وأحرف التحكم بتكسر الطلب.
// أي راوت بياخد معرّف من العميل لازم يمرّره من هنا.
export function validDocId(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 200 &&
    !value.includes("/") &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}
