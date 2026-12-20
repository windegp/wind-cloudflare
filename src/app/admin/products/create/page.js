"use client";
// Final Production Icon Fix - v2.1

import { adminFetch } from "@/lib/adminFetch";
import { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { getDb } from "@/lib/firebase";
import { doc, getDoc, setDoc, serverTimestamp, collection, getDocs, updateDoc, increment, query, where, limit } from "firebase/firestore/lite";
import EmailRecommendationPicker from "@/components/admin/EmailRecommendationPicker";
import ImageUploader from "@/components/ImageUploader";
import { uploadStoreImage, deleteStoreImage } from "@/lib/storeMedia";
import { buildVariantsFromOptions, validateVariants } from "@/lib/inventoryHelpers";
import { loadProductFlags, buildHandleChangePayload } from "@/lib/productSavePayload";
import { GENERIC_COLLECTIONS } from "@/lib/constants";
import { Loader2, Save, Plus, Minus, Star, Info, Share2, Heart, ImageIcon, X, Truck, Eye, ShieldCheck, ChevronLeft, Search, ChevronRight, ShoppingBag, CreditCard, Banknote, Smartphone, Lock, Edit2, ExternalLink, CheckSquare, Square, FolderTree, CheckCircle2, Globe, Box, Settings, Tag, AlertCircle, Database, Layout, Trash2, Monitor, Archive, Layers, ChevronDown, ChevronUp, Menu, Target, Mail, Crown, UserMinus, MonitorSmartphone, LinkIcon, Paintbrush, ListFilter, PackageSearch, ArrowRight } from '@/components/icons-extra';

export const dynamic = 'force-dynamic';

// ==========================================
// مكون الفورم الأساسي (كامل بـ 800 سطر منطقي)
// ==========================================
function CreateProductForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const productId = searchParams.get('id');
  const isEditing = !!productId;

  // 🔥 نظام التبويبات (Tabs)
  const [activeTab, setActiveTab] = useState('basic'); 

  const [availableCollections, setAvailableCollections] = useState([]);
  // جلب كل المنتجات لعملية الكروس سيل الديناميكية
  const [availableProducts, setAvailableProducts] = useState([]);
  const [crossSellFilter, setCrossSellFilter] = useState('all');

  const [isLoadingData, setIsLoadingData] = useState(isEditing);
  const [isSaving, setIsSaving] = useState(false);

  // --- إضافات شيت شوبيفاي الكاملة (Constants) ---
  const csvColors = ['fuchsia', 'jeans-blue', 'beige', 'clear', 'green', 'black', 'burgundy', 'rose', 'patterned', 'navy', 'blue', 'red', 'brown', 'pink', 'gray', 'olive', 'chocolate', 'yellow', 'purple', 'orange', 'mint', 'terracotta', 'coral-pink', 'turquoise', 'gold', 'bronze', 'silver', 'off-white'];
  const csvSizes = ['One Size', '50-80-kg', '55-90-kg', '50-90-kg', '55-95-kg', '85-kg'];
  const csvTypes = ['Knitwear', 'Prayer Dress', 'Sweatshirt', 'Shawl', 'Hoodie', 'Sets', 'dress', 'Jacket'];
  const csvCollections = [
    'Apparel & Accessories > Clothing > Clothing Tops > Sweaters',
    'Apparel & Accessories > Clothing > Traditional & Ceremonial Clothing',
    'Apparel & Accessories > Clothing > Clothing Tops > T-Shirts',
    'Apparel & Accessories > Clothing > Clothing Tops > Cardigans',
    'Apparel & Accessories > Clothing Accessories > Scarves & Shawls',
    'Apparel & Accessories > Clothing > Activewear > Activewear Sweatshirts & Hoodies > Hoodies',
    'Apparel & Accessories > Clothing > Clothing Tops > Hoodies',
    'Apparel & Accessories > Clothing > Outfit Sets',
    'Apparel & Accessories > Clothing > Clothing Tops > Tunics',
    'Apparel & Accessories > Clothing > Clothing Tops > Sweatshirts',
    'Apparel & Accessories > Clothing > Outerwear > Coats & Jackets',
    'Apparel & Accessories > Clothing > Outerwear > Coats & Jackets > Wrap Coats',
    'Apparel & Accessories > Clothing > Pants > Trousers'
  ];

  // --- إدارة الحالة (States) ---
  const [images, setImages] = useState([]);
  const [imageUrlInput, setImageUrlInput] = useState("");
  const [chargeTax, setChargeTax] = useState(false);
  const [inventoryTracked, setInventoryTracked] = useState(true);
  const [physicalProduct, setPhysicalProduct] = useState(true);
  
  const [options, setOptions] = useState(isEditing ? [] : [
    { name: 'Color', values: '' },
    { name: 'Size', values: '' }
  ]);
  
  const [colorSwatches, setColorSwatches] = useState({}); 
  // 🔥 Phase 7: variants[] الحالية المحمَّلة من Firestore عند التعديل — تُستخدَم للحفاظ
  // على بيانات كل variant (variantId, inventoryStatus, quantity...) بدل استبدالها بالكامل
  const [existingVariants, setExistingVariants] = useState([]);
  const [existingProductCollections, setExistingProductCollections] = useState([]);
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDesc, setSeoDesc] = useState("");
  const [urlHandle, setUrlHandle] = useState("");

  const [productData, setProductData] = useState({
    title: "",
    createdAt: null,
    description: "",
    category: "",
    price: "",
    compareAtPrice: "",
    costPerItem: "",
    quantity: "",
    sku: "",
    barcode: "",
    sellOutOfStock: "No",
    weight: "",
    weightUnit: "kg",
    countryOfOrigin: "Egypt",
    status: "Active",
    type: "",
    productType: "", // 🔥 Phase 7: الحقل المخصص الجديد لـ Product Type — منفصل تماماً عن Collections/categories
       vendor: "WIND",
    selectedCollections: [],
    tags: "",
    gender: "",
    ageGroup: "",
    material: "",
    pattern: "",
    themeTemplate: "Default product"
  });

  const [metafields, setMetafields] = useState({
    youMayAlsoLike: "",
    isdalBundle: "",
    sizeChart: "",
    colorsBundle: "",
    suggested: "",
    fabric: "",
    fit: "",
    customLikesCount: "",
    cartCrossSellHandles: "",
    pageCrossSellHandles: "",
    customHtmlSnippet: "",
    customHtmlPosition: "below_cart",
    customHtmlProducts: "",
    hideRelatedSection: "No",
    bundleProducts: "",
    bundleDiscount: "0",
    bundleFreeShipping: "1850",
    bundleTitle: "",
    bundleSubtitle: "",
    // منتجات «قد يعجبك أيضاً» في إيميل تأكيد الطلب (handles مرتبة، حد أقصى 6).
    emailRecommendationHandles: "",
  });

  // ==========================================
  // 2. جلب الأقسام (Collections) والمنتجات (Products)
  // ==========================================
  useEffect(() => {
    const fetchCatsAndProds = async () => {
      try {
        const db = getDb();
        // 🔥 صمام أمان: سحب بحد أقصى 1000 قسم لمنع الاستنزاف المستقبلي
        const querySnapshotCols = await getDocs(query(collection(db, "collections"), limit(1000)));
        const cols = querySnapshotCols.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setAvailableCollections(cols);

        // 🔥 صمام أمان: سحب بحد أقصى 1000 منتج
        const querySnapshotProds = await getDocs(query(collection(db, "products"), limit(1000)));
        const prods = querySnapshotProds.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setAvailableProducts(prods);

      } catch (err) {
        console.error("Error fetching data:", err);
      }
    };
    fetchCatsAndProds();
  }, []);

  // ==========================================
  // 3. جلب بيانات المنتج والربط الذكي
  // ==========================================
  useEffect(() => {
    if (productId && availableCollections.length > 0) {
      const fetchProduct = async () => {
        try {
          const db = getDb();
          const docRef = doc(db, "products", productId);
          const docSnap = await getDoc(docRef);
          
          if (docSnap.exists()) {
            const data = docSnap.data();
            
            let combinedSlugs = [];

            const existingEntries = data.categories || data.collections || [];
            const entriesArray = Array.isArray(existingEntries) ? existingEntries : [existingEntries];

            entriesArray.forEach(entry => {
              if (typeof entry === 'string') {
                const cleanEntry = entry.replace(/^\/+/, '');
                const isDirectSlug = availableCollections.find(c => c.slug === cleanEntry);
                if (isDirectSlug) {
                  combinedSlugs.push(cleanEntry);
                }
                else {
                  const matchInString = availableCollections.find(c => 
                    entry.toLowerCase().includes(c.name.toLowerCase()) || 
                    entry.toLowerCase().includes(c.slug.toLowerCase())
                  );
                  if (matchInString) combinedSlugs.push(matchInString.slug);
                }
              }
            });

            if (data.type) {
              const typeToSearch = data.type.toLowerCase().trim();
              const matchedByType = availableCollections.find(c => 
                c.slug === typeToSearch.replace(/\s+/g, '-') || 
                c.name.toLowerCase() === typeToSearch
              );
              if (matchedByType && !combinedSlugs.includes(matchedByType.slug)) {
                combinedSlugs.push(matchedByType.slug);
              }
            }

           const finalSelected = [...new Set(combinedSlugs)];

          setExistingProductCollections(finalSelected);

          // 🔥 الحقول التلاتة دي كانت بتتحفظ من الافتراضي في الـstate مش من
          // المستند، فأول حفظ لمنتج مخالف للافتراضي كان بيصفّرها. القيمة
          // المخزّنة هي اللي بتغلب دلوقتي (نفس الافتراضيات لو الحقل مش موجود).
          const storedFlags = loadProductFlags(data);
          setChargeTax(storedFlags.chargeTax);
          setInventoryTracked(storedFlags.inventoryTracked);
          setPhysicalProduct(storedFlags.physicalProduct);

          setProductData({
              title: data.title || "",
              createdAt: data.createdAt || null,
              description: data.description || "",
              category: data.category || "",
              price: data.price || "",
              compareAtPrice: data.compareAtPrice || "",
              costPerItem: data.costPerItem || "",
              quantity: data.quantity || "",
              sku: data.sku || "",
              barcode: data.barcode || "",
              sellOutOfStock: data.sellOutOfStock || "No",
              weight: data.weight || "",
              weightUnit: data.weightUnit || "kg",
              countryOfOrigin: data.countryOfOrigin || "Egypt",
              status: data.status || "Active",
              type: data.type || "",
              productType: data.productType || "",
                           vendor: data.vendor || "WIND",
              selectedCollections: finalSelected,
              tags: data.tags || "",
              gender: data.gender || "",
              ageGroup: data.ageGroup || "",
              material: data.material || "",
              pattern: data.pattern || "",
              themeTemplate: data.themeTemplate || "Default product"
            });

            setImages(data.images || (data.image ? [data.image] : []));
            setSeoTitle(data.seo?.title || "");
            setSeoDesc(data.seo?.description || "");
            setUrlHandle(data.seo?.handle || productId);
            setColorSwatches(data.colorSwatches || {});
            setExistingVariants(Array.isArray(data.variants) ? data.variants : []);

            setMetafields({
              youMayAlsoLike: data.metafields?.youMayAlsoLike || "",
              isdalBundle: data.metafields?.isdalBundle || "",
              sizeChart: data.metafields?.sizeChart || "",
              colorsBundle: data.metafields?.colorsBundle || "",
              suggested: data.metafields?.suggested || "",
              fabric: data.metafields?.fabric || "",
              fit: data.metafields?.fit || "",
              customLikesCount: data.metafields?.customLikesCount || "",
              cartCrossSellHandles: data.metafields?.cartCrossSellHandles || "",
              pageCrossSellHandles: data.metafields?.pageCrossSellHandles || "",
              customHtmlSnippet: data.metafields?.customHtmlSnippet || "",
              customHtmlPosition: data.metafields?.customHtmlPosition || "below_cart",
    customHtmlProducts: data.metafields?.customHtmlProducts || "",
    hideRelatedSection: data.metafields?.hideRelatedSection || "No",
    bundleProducts: data.metafields?.bundleProducts || "",
    bundleDiscount: data.metafields?.bundleDiscount || "0",
    bundleFreeShipping: data.metafields?.bundleFreeShipping || "1850",
    bundleTitle: data.metafields?.bundleTitle || "",
    bundleSubtitle: data.metafields?.bundleSubtitle || "",
    emailRecommendationHandles: data.metafields?.emailRecommendationHandles || "",
            });

            if (data.options && data.options.length > 0) {
              setOptions(data.options);
            } else if (data.variants && data.variants.length > 0) {
              const loadedOptions = [];
              const opt1Name = data.variants[0].option1Name;
              if (opt1Name) {
                const vals = [...new Set(data.variants.map(v => v.option1Value))].filter(Boolean).join(', ');
                loadedOptions.push({ name: opt1Name, values: vals });
              }
              setOptions(loadedOptions.length > 0 ? loadedOptions : [ { name: 'Color', values: '' }, { name: 'Size', values: '' } ]);
            }
          }
        } catch (error) {
          console.error("Error loading product:", error);
        } finally {
          setIsLoadingData(false);
        }
      };
      fetchProduct();
    }
  }, [productId, availableCollections]);

  // ==========================================
  // 4. دوال التحكم (Handlers)
  // ==========================================
  const handleProductChange = (e) => {
    const { name, value } = e.target;
    setProductData(prev => ({ ...prev, [name]: value }));
  };

  const handleMetafieldChange = (e) => {
    const { name, value } = e.target;
    setMetafields(prev => ({ ...prev, [name]: value }));
  };

  const handleCollectionToggle = (colSlug) => {
    const current = productData.selectedCollections || [];
    if (current.includes(colSlug)) {
      setProductData({ ...productData, selectedCollections: current.filter(c => c !== colSlug) });
    } else {
      setProductData({ ...productData, selectedCollections: [...current, colSlug] });
    }
  };

  const handleDynamicCrossSellToggle = (handle, targetMetafield) => {
    let currentHandles = metafields[targetMetafield] ? metafields[targetMetafield].split(',').map(s => s.trim()).filter(Boolean) : [];
    if (currentHandles.includes(handle)) {
      currentHandles = currentHandles.filter(h => h !== handle);
    } else {
      currentHandles.push(handle);
    }
    setMetafields(prev => ({ ...prev, [targetMetafield]: currentHandles.join(', ') }));
  };

  const handleUploadSuccess = (urls) => {
    if (Array.isArray(urls)) {
      setImages((prev) => [...prev, ...urls]);
    } else {
      setImages((prev) => [...prev, urls]);
    }
  };

  // 🔥 استبدال صورة الغلاف (images[0]) بالكامل بصورة جديدة — رفع + استبدال الموضع
  // نفسه في المصفوفة. Deletion is deferred until the product save succeeds.
  const [isReplacingCover, setIsReplacingCover] = useState(false);
  const [pendingDeletedUrls, setPendingDeletedUrls] = useState([]);
  const handleReplaceCoverImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = null;
    if (!file) return;

    setIsReplacingCover(true);
    const oldCoverUrl = images[0];
    try {
      const newUrl = await uploadStoreImage(file, "product");

      // استبدال حقيقي للموضع الأول، مش إضافة صورة جديدة
      setImages((prev) => {
        const next = [...prev];
        next[0] = newUrl;
        return next;
      });

      // لا نحذف الصورة القديمة الآن — نحتفظ بها معلّقة لحد ما الحفظ ينجح فعلياً
      if (oldCoverUrl) {
        setPendingDeletedUrls((prev) => [...prev, oldCoverUrl]);
      }
    } catch (err) {
      console.error("Cover replace failed:", err);
      alert("فشل استبدال صورة الغلاف. حاول مرة أخرى.");
    } finally {
      setIsReplacingCover(false);
    }
  };
  
  const handleAddImageUrl = () => {
    if (imageUrlInput.trim() !== "") {
      setImages((prev) => [...prev, imageUrlInput.trim()]);
      setImageUrlInput(""); 
    }
  };

  const removeImage = (indexToRemove) => {
    const removedUrl = images[indexToRemove];
    setImages(images.filter((_, index) => index !== indexToRemove));
    // Defer deletion until the product save succeeds; legacy ImageKit URLs are retained.
    if (removedUrl) {
      setPendingDeletedUrls((prev) => [...prev, removedUrl]);
    }
  };

  const moveImageLeft = (index) => {
    if (index === 0) return; 
    const newImages = [...images];
    [newImages[index - 1], newImages[index]] = [newImages[index], newImages[index - 1]];
    setImages(newImages);
  };

  const moveImageRight = (index) => {
    if (index === images.length - 1) return; 
    const newImages = [...images];
    [newImages[index + 1], newImages[index]] = [newImages[index], newImages[index + 1]];
    setImages(newImages);
  };

  const addOption = () => setOptions([...options, { name: '', values: '' }]);
  const removeOption = (index) => setOptions(options.filter((_, i) => i !== index));
  const updateOption = (index, field, value) => {
    const newOptions = [...options];
    newOptions[index][field] = value;
    setOptions(newOptions);
  };

  const isColorOption = (name) => {
    if (!name) return false;
    const n = name.toLowerCase().trim();
    return n.includes('color') || n.includes('colour') || n.includes('لون') || n.includes('الوان');
  };

  const isSizeOption = (name) => {
    if (!name) return false;
    const n = name.toLowerCase().trim();
    return n.includes('size') || n.includes('مقاس') || n.includes('حجم');
  };

  const appendOptionValue = (index, val) => {
    const currentValues = options[index].values;
    const currentArr = currentValues.split(',').map(s => s.trim()).filter(Boolean);
    if (!currentArr.includes(val)) {
      currentArr.push(val);
      updateOption(index, 'values', currentArr.join(', '));
    }
  };

  // ==========================================
  // 5. الحفظ الفعلي
  // ==========================================
  const handleSaveProduct = async () => {
    if (!productData.title) return alert("يرجى إدخال عنوان المنتج على الأقل!");
    
    setIsSaving(true);
    try {
      const handleToUse = urlHandle || productData.title.toLowerCase().trim().replace(/\s+/g, '-');

      // 🔥 ترحيل آمن للرابط: لو كنا بنعدّل منتج موجود، وغيّر المستخدم الرابط (handle)،
      // فلازم نستخدم الرابط الجديد كـ Document ID الفعلي (مش نفضل عالقين في الـ ID القديم للأبد).
      // الـ Document ID في Firestore غير قابل للتعديل المباشر، فالطريقة الآمنة الوحيدة هي:
      // 1) نتأكد إن الرابط الجديد متاح (لا يخص منتج آخر).
      // 2) نحفظ المنتج بكل بياناته على الـ ID الجديد.
      // 3) نحوّل المستند القديم (بدون حذفه نهائياً) إلى مستند Redirect بسيط،
      //    يحمل status مختلف عن "Active" (فيُستثنى تلقائياً من الكتالوج وصفحات العرض)
      //    وحقل redirectedTo يشير للرابط الجديد، لتستطيع صفحة المنتج (page.js)
      //    عمل تحويل 301 تلقائي من الرابط القديم بدل عرض صفحة فاضية أو 404.
      const isHandleChanged = isEditing && handleToUse !== productId;
      let documentId = isEditing ? productId : handleToUse;

      if (isHandleChanged) {
        const db = getDb();
        // تأكيد أمان: الرابط الجديد غير مستخدم فعلاً من منتج نشط آخر (غير هذا المنتج نفسه)
        const newDocSnap = await getDoc(doc(db, "products", handleToUse));
        if (newDocSnap.exists()) {
          const existingData = newDocSnap.data();
          // 🔥 لو المستند الموجود هو فقط علامة Redirect خفيفة (لا منتج نشط فعلياً)،
          // يُسمح بالكتابة فوقه — هذا يحدث مثلاً لو رجع المستخدم رابطاً قديماً
          // كان قد حوّله بنفسه من قبل لمنتج آخر، ثم تراجع عن ذلك.
          if (existingData.status === "Redirected") {
            // تأكيد أمان إضافي: نتحقق ألا يكون منتج آخر (غير هذا) يعتمد على هذا
            // الرابط القديم كـ "وجهة تحويل" نشطة حالياً، فهذا سيكسر سلسلة الترحيل له
            const dependentQuery = query(
              collection(db, "products"),
              where("redirectedTo", "==", handleToUse)
            );
            const dependentSnap = await getDocs(dependentQuery);
            const hasOtherDependents = dependentSnap.docs.some((d) => d.id !== productId);
            if (hasOtherDependents) {
              setIsSaving(false);
              return alert(
                `لا يمكن استخدام هذا الرابط "${handleToUse}" — هناك منتج آخر يعتمد عليه حالياً كرابط قديم محوَّل. اختر رابطاً مختلفاً.`
              );
            }
            // آمن للاستخدام — سيُكتب فوقه بالكامل لاحقاً (بدون merge)
          } else {
            setIsSaving(false);
            return alert(
              `لا يمكن استخدام هذا الرابط "${handleToUse}" — يوجد منتج آخر بنفس الرابط بالفعل. اختر رابطاً مختلفاً.`
            );
          }
        }
        documentId = handleToUse;
      }

      // 🔥 تنظيف WIND: نعتمد على collections فقط ونحذف categories المكررة لتوفير الكوتا
        // ✅ استخدام Set هنا يمنع أي تكرار (مثل وجود "shop-all" و "/shop-all" معاً) عند الحفظ
        const cleanCollections = Array.from(
          new Set((productData.selectedCollections || []).map(slug => slug.replace(/^\//, '').trim()).filter(Boolean))
        );
        
        // 🔥 تنظيف WIND: استخراج البيانات واستبعاد الحقول المكررة والقديمة تماماً
        const { selectedCollections, categories, Price, type, category, productCategory, barcode, ...pureData } = productData;

        // 🔥 Phase 7 — القرار المعماري النهائي: صفحة الإنشاء هي المصدر الرسمي الوحيد لـ variants[].
        // كل variant يرث price/compareAtPrice من المنتج (لا فروق أسعار حالياً)،
        // و variant جديد كلياً يحصل على quantity=0 (أو ما أدخله الأدمن) و inventoryStatus=IN_STOCK.
        // أي variant موجود مسبقاً (نفس تركيبة Color×Size) يحافظ على كل بياناته كما هي.
        const defaultQty = Math.max(0, parseInt(productData.quantity, 10) || 0);
        let variants = buildVariantsFromOptions(options, existingVariants, { defaultQuantity: defaultQty });
                variants = variants.map((v) => ({
          ...v,
          price: productData.price || "0",
          compareAtPrice: productData.compareAtPrice || "",
        }));

        const { valid, errors } = validateVariants(variants);
        if (!valid) {
          setIsSaving(false);
          return alert("⚠️ لا يمكن حفظ المنتج:\n\n" + errors.join("\n"));
        }

        // 🔥 Phase 7: Product Type إلزامي، ويجب أن يكون slug معروف من قائمة
        // Collections الفعلية — يمنع القيم الفاضية أو غير الصالحة قبل أي كتابة لـ Firestore.
        // 🔥 Phase 7: نفس الاستبعاد المُطبَّق على قائمة الـ Dropdown — يمنع حفظ
        // قيمة تسويقية حتى لو وصلت بطريقة غير متوقعة (state قديم، إلخ).
        const isValidProductType =
          productData.productType &&
          !GENERIC_COLLECTIONS.has(productData.productType) &&
          availableCollections.some((c) => c.slug === productData.productType);
        if (!isValidProductType) {
          setIsSaving(false);
          return alert("⚠️ لا يمكن حفظ المنتج:\n\nيجب اختيار نوع المنتج (Product Type) من القائمة.");
        }

        const finalProduct = {
          ...pureData,
          categories: cleanCollections, // 🔥 حفظ الأقسام هنا عشان الموقع القديم يقرأها
          collections: cleanCollections, // 🔥 وحفظها هنا كمان عشان التنظيم الجديد
          images,
          chargeTax,
          options,
          variants, // 🔥 Phase 7: المصدر الرسمي الوحيد للمخزون من الآن فصاعداً
          colorSwatches,
          inventoryTracked,
          physicalProduct,
          price: productData.price,
          compareAtPrice: productData.compareAtPrice || "",
          seo: {
            title: seoTitle || productData.title,
            description: seoDesc || productData.description.substring(0, 160),
            handle: handleToUse
          },
          metafields,
          updatedAt: serverTimestamp(),

          // 🔥 حذف الحقول المكررة والقديمة (تم الإبقاء على categories)
          // 🔥 category: تم إصلاح الحفظ — كانت تُصفَّر لـ null دائمًا رغم اختيار
          // الأدمن لها فعليًا في الواجهة. الآن تُحفَظ قيمتها الحقيقية (أو null
          // لو لم يُدخِل الأدمن شيئًا). لا تأثير على productType/categories/
          // selectedCollections، ولا تُستخدَم كمصدر تصنيف في أي feed حاليًا.
          Price: null,
          type: null,
          category: productData.category || null,
          productCategory: null,
          barcode: productData.barcode || "",
        };
        

      if (!isEditing) {
        finalProduct.createdAt = serverTimestamp();
      }
      if (isHandleChanged) {
        // نحافظ على تاريخ الإنشاء الأصلي عند الترحيل (لا نعتبره منتجاً جديداً)
        finalProduct.createdAt = productData.createdAt || serverTimestamp();
      }

      const db = getDb();
      // 🔥 تغيير الـhandle بينشئ مستند على الـid الجديد. الكتابة القديمة كانت
      // full replace، فأي حقل مش بتكتبه الصفحة (showInOrderEmail، حقول بوسطا،
      // redirectedTo…) كان بيضيع. دلوقتي بنبدأ من مستند المنتج القديم ونطبّق
      // فوقه اللي الصفحة كتبته، فمفيش حقل بيتفقد.
      let documentPayload = finalProduct;
      if (isHandleChanged) {
        const previousSnap = await getDoc(doc(db, "products", productId));
        documentPayload = buildHandleChangePayload(
          previousSnap.exists() ? previousSnap.data() : {},
          finalProduct,
        );
      }
    await setDoc(
  doc(db, "products", documentId),
  documentPayload,
  { merge: !isHandleChanged }
);

      // 🔥 الحفظ نجح فعلياً — دلوقتي بس نحذف أي صور غلاف قديمة كانت معلّقة
      // (لو فشل الحفظ أو المستخدم قفل الصفحة قبل كده، الصور دي كانت هتفضل موجودة)
            const urlsToDelete = pendingDeletedUrls.filter(
        (url) => url && !images.includes(url)
      );

      if (urlsToDelete.length > 0) {
  const deletionResults = await Promise.all(
    urlsToDelete.map(async (url) => ({
      url,
      result: await deleteStoreImage(url),
    }))
  );

  const failedUrls = deletionResults
    .filter(({ result }) => result?.success === false)
    .map(({ url }) => url);

  // Keep failed deletions pending so they are not silently forgotten.
  setPendingDeletedUrls((prev) =>
    prev.filter(
      (url) => images.includes(url) || failedUrls.includes(url)
    )
  );

  if (failedUrls.length > 0) {
    console.error("Some old R2 images could not be deleted:", failedUrls);

    alert(
      `تم حفظ المنتج بنجاح، لكن تعذر حذف ${failedUrls.length} من الصور القديمة. الصور الجديدة محفوظة، ويمكن مراجعة الصور القديمة وحذفها لاحقًا.`
    );
  }
}

      // 🔥 الخطوة الأخيرة من الترحيل الآمن: تحويل المستند القديم لمستند Redirect
      // (بدون حذفه نهائياً — يحافظ على أي بيانات/مراجع قديمة، فقط يصبح غير نشط ويوجّه الزوار)
      if (isHandleChanged) {
        try {
          // ⚠️ بدون merge: true عمداً — الهدف استبدال المستند القديم بالكامل
          // بمستند Redirect خفيف، لا دمج الحقول الجديدة فوق بيانات المنتج
          // الكاملة القديمة (التي كانت تبقى محتفظة بها بالكامل مع merge: true،
          // فيظهر "منتج مكرر" بنفس كل البيانات في قائمة الإدارة).
          await setDoc(doc(db, "products", productId), {
            status: "Redirected", // 🔥 مختلف عن "Active" فيُستثنى تلقائياً من الكتالوج
            redirectedTo: documentId, // الرابط الجديد، تستخدمه صفحة المنتج لعمل تحويل 301
            title: productData.title, // نحتفظ بالعنوان فقط للعرض التوضيحي في قائمة الإدارة
            categories: [], // إخراجه من كل صفحات الكولكشن فوراً
            collections: [],
            updatedAt: serverTimestamp(),
          });

          // مسح كاش الرابط القديم فوراً، عشان الزوار يبدأوا ياخدوا التحويل الجديد على طول
          await adminFetch("/api/revalidate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: 'product', id: productId })
          });
        } catch (e) {
          console.error("WIND Error: Old product redirect setup failed", e);
        }
      }

      // 🔥 مسح KV Cache للمنتج والصفحة الرئيسية عند الحفظ
      try {
        await adminFetch("/api/revalidate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: 'product', id: documentId })
        });
      } catch (e) { 
        console.error("WIND Error: Product revalidate failed", e); 
      }
      
      // 🔥 مسح كاش الكتالوج (Facebook Catalog) عند الحفظ — يضمن تحديث الكاش فوراً
      try {
        await adminFetch("/api/revalidate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: 'fb_catalog' })
        });
      } catch (e) {
        console.error("WIND Error: FB Catalog revalidate failed", e);
      }
      
      // 🔥 مسح كاش كل الـCollections القديمة والجديدة عند الحفظ.
// مهم جداً: الـCollections القديمة لازم يتم مسحها أيضاً،
// لأن إزالة المنتج منها لا يمكن اكتشافها من finalProduct بعد الحفظ.
const collectionsToRevalidate = Array.from(
  new Set([
    ...(existingProductCollections || []),
    ...(finalProduct.collections || []),
  ])
);

if (collectionsToRevalidate.length > 0) {
  try {
    await Promise.all(
      collectionsToRevalidate.map(async (slug) => {
        await adminFetch("/api/revalidate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "collection",
            slug,
          }),
        });
      })
    );
  } catch (e) {
    console.error("WIND Error: Collections revalidate failed", e);
  }
}

      // 🔥 Update product counter atomically (only for new products, not edits)
      if (!isEditing) {
        try {
          await updateDoc(doc(db, "System", "Stats"), {
            productsCount: increment(1)
          });
        } catch (counterError) {
          console.error("Counter update failed:", counterError);
          // Don't fail the whole operation if counter fails
        }
      }
      
      alert(isEditing ? "تم تحديث بيانات WIND بنجاح! ✨" : "تم إضافة المنتج بنجاح! 🚀");
      router.push('/admin/products'); 
      
    } catch (error) {
      console.error("Save Error:", error);
      alert("حدث خطأ أثناء الحفظ، يرجى مراجعة الصلاحيات.");
    } finally {
      setIsSaving(false);
    }
  };

  // ==========================================
  // 6. واجهة المستخدم 
  // ==========================================
  if (isLoadingData) {
    return (
      <div className="min-h-screen bg-[#f4f6f8] flex flex-col items-center justify-center text-[#202223] gap-4">
        <Loader2 className="animate-spin text-[#008060]" size={50} />
        <h2 className="text-sm font-bold text-gray-500">جاري تحميل بيانات المنتج...</h2>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f8] font-sans pb-24 text-[#202223]" dir="rtl">
      <div className="max-w-6xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
      
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
          <div className="flex items-center gap-4">
            <button onClick={() => router.back()} className="p-2 border border-gray-300 rounded-lg hover:bg-gray-100 transition-colors text-gray-600 bg-white">
              <ArrowRight size={20} />
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-[#202223] flex items-center gap-2">
                {isEditing ? "تعديل المنتج" : "إضافة منتج جديد"}
              </h1>
            </div>
          </div>
          <div className="w-full sm:w-auto">
            <button 
              onClick={handleSaveProduct} 
              disabled={isSaving}
              className="w-full sm:w-auto bg-[#008060] text-white px-8 py-2.5 rounded-xl font-bold hover:bg-[#006e52] transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />} 
              {isEditing ? "حفظ التعديلات" : "حفظ المنتج"}
            </button>
          </div>
        </div>

        <div className="flex gap-2 mb-6 border-b border-gray-200">
          <button 
            onClick={() => setActiveTab('basic')}
            className={`px-6 py-3 font-bold text-sm rounded-t-lg transition-colors flex items-center gap-2 ${activeTab === 'basic' ? 'bg-white text-[#008060] border-t border-r border-l border-gray-200 -mb-px' : 'text-gray-500 hover:bg-gray-100'}`}
          >
            <Box size={16} /> البيانات الأساسية
          </button>
          <button 
            onClick={() => setActiveTab('advanced')}
            className={`px-6 py-3 font-bold text-sm rounded-t-lg transition-colors flex items-center gap-2 ${activeTab === 'advanced' ? 'bg-white text-[#008060] border-t border-r border-l border-gray-200 -mb-px' : 'text-gray-500 hover:bg-gray-100'}`}
          >
            <Paintbrush size={16} /> مدخلات المنتج المخصص
          </button>
        </div>

        <div className={`grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 relative items-start ${activeTab === 'basic' ? 'grid' : 'hidden'}`}>
          
          <div className="lg:col-span-2 space-y-6">
            
            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <div className="mb-6">
                <label className="block text-sm font-bold text-[#202223] mb-2">
                  العنوان (Title)
                </label>
                <input 
                  type="text" 
                  name="title"
                  value={productData.title}
                  onChange={handleProductChange}
                  placeholder="مثال: قميص قطني قصير الأكمام" 
                  className="w-full bg-white border border-gray-300 px-4 py-2.5 rounded-lg text-sm focus:border-[#008060] focus:ring-1 focus:ring-[#008060] outline-none transition-all text-[#202223]" 
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-[#202223] mb-2">
                  الوصف (Description)
                </label>
                <div className="rounded-lg border border-gray-300 overflow-hidden focus-within:border-[#008060] focus-within:ring-1 focus-within:ring-[#008060] transition-all bg-white">
                   <div className="bg-gray-50 px-3 py-2 border-b border-gray-200 flex gap-3 items-center">
                      <span className="font-bold cursor-help hover:text-black">B</span>
                      <span className="font-bold cursor-help hover:text-black italic">I</span>
                      <span className="font-bold cursor-help hover:text-black underline">U</span>
                   </div>
                   <textarea 
                    name="description"
                    value={productData.description}
                    onChange={handleProductChange}
                    rows="8" 
                    className="w-full p-4 text-sm text-[#202223] outline-none resize-y"
                    placeholder="أدخل وصفاً تفصيلياً للمنتج..."
                   ></textarea>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <div className="flex justify-between items-center mb-4">
                 <h3 className="text-sm font-bold text-[#202223]">الوسائط (Media)</h3>
              </div>
              
              <div className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center bg-gray-50 hover:bg-gray-100 transition-colors group relative">
                <ImageUploader onUploadSuccess={handleUploadSuccess} purpose="product" />
                
                <div className="mt-6 pt-6 border-t border-gray-200 flex flex-col sm:flex-row gap-3">
                  <input 
                    type="url" 
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    placeholder="إضافة صورة عبر الرابط (URL)..." 
                    className="flex-1 bg-white border border-gray-300 px-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]"
                  />
                  <button 
                    onClick={handleAddImageUrl} 
                    type="button" 
                    className="bg-white border border-gray-300 text-[#202223] px-6 py-2 rounded-lg text-sm font-bold hover:bg-gray-50 transition-colors whitespace-nowrap"
                  >
                    إضافة رابط
                  </button>
                </div>
              </div>

              {images.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-4 mt-6">
                  {images.map((src, i) => (
                    <div key={i} className="relative aspect-square-fallback rounded-lg overflow-hidden border border-gray-200 group bg-gray-50">
                      <img src={src} className="w-full h-full object-cover" alt="product media"/>
                      
                      <div className="absolute top-1.5 right-1.5 bg-black/70 text-white text-[9px] font-bold px-1.5 py-0.5 rounded shadow">
                        {i === 0 ? "الغلاف" : i + 1}
                      </div>

                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                        {i === 0 && (
                          <label
                            className={`p-1.5 bg-white text-gray-800 rounded shadow-sm transition-colors cursor-pointer ${isReplacingCover ? 'opacity-60 pointer-events-none' : 'hover:bg-gray-200'}`}
                            title="استبدال صورة الغلاف"
                          >
                            {isReplacingCover ? <Loader2 size={15} className="animate-spin" /> : <Edit2 size={15} />}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={handleReplaceCoverImage}
                              disabled={isReplacingCover}
                            />
                          </label>
                        )}
                        {i > 0 && (
                          <button 
                            type="button"
                            onClick={() => moveImageLeft(i)} 
                            className="p-1 bg-white text-gray-800 rounded hover:bg-gray-200 transition-colors shadow-sm"
                            title="تحريك للأول"
                          >
                            <ChevronRight size={16} />
                          </button>
                        )}

                        <button 
                          type="button"
                          onClick={() => removeImage(i)} 
                          className="p-1.5 bg-red-50 text-red-600 rounded hover:bg-red-100 transition-colors shadow-sm"
                          title="حذف الصورة"
                        >
                          <Trash2 size={15} />
                        </button>

                        {i < images.length - 1 && (
                          <button 
                            type="button"
                            onClick={() => moveImageRight(i)} 
                            className="p-1 bg-white text-gray-800 rounded hover:bg-gray-200 transition-colors shadow-sm"
                            title="تحريك للآخر"
                          >
                            <ChevronLeft size={16} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <label className="block text-sm font-bold text-[#202223] mb-2">
                 التصنيف الأساسي (Category)
              </label>
              <input 
                type="text" 
                name="category"
                value={productData.category}
                onChange={handleProductChange}
                list="csv-collections"
                placeholder="ابحث عن تصنيف..." 
                className="w-full bg-white border border-gray-300 px-4 py-2.5 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
              />
              <p className="text-xs text-gray-500 mt-2">يحدد الفئة الضريبية ويساعد في تحسين محركات البحث.</p>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <h3 className="text-sm font-bold text-[#202223] mb-4">التسعير (Pricing)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">السعر (Price)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-gray-500 text-sm">E£</span>
                    <input 
                      type="number" 
                      name="price"
                      value={productData.price}
                      onChange={handleProductChange}
                      placeholder="0.00" 
                      className="w-full bg-white border border-gray-300 pl-10 pr-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">السعر قبل الخصم (Compare at price)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-gray-500 text-sm">E£</span>
                    <input 
                      type="number" 
                      name="compareAtPrice"
                      value={productData.compareAtPrice}
                      onChange={handleProductChange}
                      placeholder="0.00" 
                      className="w-full bg-white border border-gray-300 pl-10 pr-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                    />
                  </div>
                </div>
              </div>
              
              <div className="pt-6 border-t border-gray-100 flex flex-col sm:flex-row gap-6 items-start sm:items-center justify-between">
                <div className="w-full sm:w-1/2">
                  <label className="block text-xs text-gray-600 mb-1.5">التكلفة (Cost per item)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-gray-500 text-sm">E£</span>
                    <input 
                      type="number" 
                      name="costPerItem"
                      value={productData.costPerItem}
                      onChange={handleProductChange}
                      placeholder="0.00" 
                      className="w-full bg-white border border-gray-300 pl-10 pr-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                    />
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <input 
                    type="checkbox" 
                    id="chargeTax"
                    checked={chargeTax}
                    onChange={() => setChargeTax(!chargeTax)}
                    className="w-4 h-4 text-[#008060] border-gray-300 rounded focus:ring-[#008060]"
                  />
                  <label htmlFor="chargeTax" className="text-sm text-gray-700 cursor-pointer">فرض ضرائب على هذا المنتج</label>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <h3 className="text-sm font-bold text-[#202223] mb-4">المخزون (Inventory)</h3>
              
              <div className="mb-6 flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <input 
                    type="checkbox" 
                    id="inventoryTracked"
                    checked={inventoryTracked}
                    onChange={() => setInventoryTracked(!inventoryTracked)}
                    className="w-4 h-4 text-[#008060] border-gray-300 rounded focus:ring-[#008060]"
                  />
                  <label htmlFor="inventoryTracked" className="text-sm text-gray-700 cursor-pointer">تتبع الكمية (Track quantity)</label>
                </div>
                <div className="flex items-center gap-3">
                  <input 
                    type="checkbox" 
                    id="sellOutOfStock"
                    checked={productData.sellOutOfStock === "Yes"}
                    onChange={(e) => handleProductChange({ target: { name: 'sellOutOfStock', value: e.target.checked ? "Yes" : "No" }})}
                    className="w-4 h-4 text-[#008060] border-gray-300 rounded focus:ring-[#008060]"
                  />
                  <label htmlFor="sellOutOfStock" className="text-sm text-gray-700 cursor-pointer">الاستمرار في البيع عند نفاد الكمية</label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6 pt-6 border-t border-gray-100">
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">الكمية المتاحة</label>
                  <input 
                    type="number" 
                    name="quantity"
                    value={productData.quantity}
                    onChange={handleProductChange}
                    placeholder="0" 
                    className="w-full bg-white border border-gray-300 px-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">رمز الصنف (SKU)</label>
                  <input 
                    type="text" 
                    name="sku" 
                    value={productData.sku} 
                    onChange={handleProductChange} 
                    className="w-full bg-white border border-gray-300 px-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">الباركود (Barcode)</label>
                  <input 
                    type="text" 
                    name="barcode" 
                    value={productData.barcode} 
                    onChange={handleProductChange} 
                    className="w-full bg-white border border-gray-300 px-4 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] transition-all text-[#202223]" 
                  />
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <div className="flex justify-between items-center mb-6">
                 <h3 className="text-sm font-bold text-[#202223]">البدائل (Variants)</h3>
                 <button onClick={addOption} className="text-[#005bd3] text-sm font-bold hover:underline">+ إضافة خيارات أخرى</button>
              </div>
              
              <div className="space-y-4">
                {options.map((option, index) => (
                  <div key={index} className="bg-gray-50 border border-gray-200 p-4 sm:p-5 rounded-xl relative group">
                    <button 
                      onClick={() => removeOption(index)} 
                      className="absolute top-2 left-2 text-gray-400 hover:text-red-600 transition-colors p-1"
                      title="إزالة هذا الخيار"
                    >
                      <X size={16} />
                    </button>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-gray-700 mb-1.5">اسم الخيار (Option name)</label>
                        <input 
                          type="text" 
                          value={option.name} 
                          onChange={(e) => updateOption(index, 'name', e.target.value)} 
                          placeholder="مثال: Color أو Size" 
                          className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-700 mb-1.5">القيم (مفصولة بفاصلة)</label>
                        <input 
                          type="text" 
                          value={option.values} 
                          onChange={(e) => updateOption(index, 'values', e.target.value)} 
                          placeholder="Red, Blue, Green" 
                          className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                        />
                      </div>
                      
                      {isColorOption(option.name) && (
                        <div className="col-span-1 sm:col-span-2 mt-1">
                          <span className="text-[10px] text-gray-500 font-bold mb-2 block">ألوان مقترحة (اضغط للإضافة السريعة):</span>
                          <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto custom-scrollbar p-1">
                            {csvColors.map(c => (
                              <button 
                                key={c} 
                                type="button" 
                                onClick={() => appendOptionValue(index, c)}
                                className="bg-white hover:bg-[#008060] hover:text-white text-[#202223] text-[11px] px-3 py-1.5 rounded-full transition-colors border border-gray-300 shadow-sm"
                              >
                                {c}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {isSizeOption(option.name) && (
                        <div className="col-span-1 sm:col-span-2 mt-1">
                          <span className="text-[10px] text-gray-500 font-bold mb-2 block">مقاسات مقترحة (اضغط للإضافة السريعة):</span>
                          <div className="flex flex-wrap gap-2">
                            {csvSizes.map(s => (
                              <button 
                                key={s} 
                                type="button" 
                                onClick={() => appendOptionValue(index, s)}
                                className="bg-white hover:bg-[#008060] hover:text-white text-[#202223] text-[11px] px-3 py-1.5 rounded-full transition-colors border border-gray-300 shadow-sm"
                              >
                                {s}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {isColorOption(option.name) && option.values.trim() !== '' && (
                      <div className="mt-4 bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
                        <label className="block text-xs font-bold text-[#202223] mb-3">ربط الألوان بصور المنتج</label>
                        
                        {images.length === 0 ? (
                          <p className="text-xs text-red-600 bg-red-50 border border-red-100 p-2.5 rounded-md">أضف صوراً للمنتج في الأعلى لتتمكن من ربطها بالألوان.</p>
                        ) : (
                          <div className="flex flex-col gap-3">
                            {option.values.split(',').map(val => val.trim()).filter(Boolean).map((colorName, i) => (
                              <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-3 bg-gray-50 px-3 py-2.5 rounded-lg border border-gray-200">
                                <span className="text-xs font-bold text-[#202223] w-20 shrink-0">{colorName}:</span>
                                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
                                  {images.map((imgUrl, imgIdx) => (
                                    <img
                                      key={imgIdx}
                                      src={imgUrl}
                                      onClick={() => setColorSwatches({...colorSwatches, [colorName]: imgUrl})}
                                      className={`w-10 h-10 shrink-0 rounded object-cover cursor-pointer border-2 transition-all duration-200 ${colorSwatches[colorName] === imgUrl ? 'border-[#008060] shadow-sm scale-105' : 'border-transparent opacity-60 hover:opacity-100'}`}
                                      alt={`اختيار صورة لـ ${colorName}`}
                                    />
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <h3 className="text-sm font-bold text-[#202223] mb-4">بيانات مخصصة (Metafields)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                 {Object.keys(metafields).map((key) => {
                  if (['customLikesCount', 'cartCrossSellHandles', 'pageCrossSellHandles', 'customHtmlSnippet', 'customHtmlPosition', 'customHtmlProducts', 'hideRelatedSection', 'bundleProducts', 'bundleDiscount', 'bundleFreeShipping', 'bundleTitle', 'bundleSubtitle'].includes(key)) {
                     return null;
                   }
                   return (
                   <div key={key}>
                      <label className="block text-xs text-gray-600 mb-1.5 capitalize">{key.replace(/([A-Z])/g, ' $1')}</label>
                      <input 
                        type="text" 
                        name={key} 
                        value={metafields[key]} 
                        onChange={handleMetafieldChange} 
                        className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                      />
                   </div>
                 )})}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-sm">
              <h3 className="text-sm font-bold text-[#202223] mb-1">محركات البحث (SEO)</h3>
              <p className="text-xs text-gray-500 mb-5">كيف سيظهر منتجك في نتائج بحث جوجل.</p>
              
              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">عنوان الصفحة (Page title)</label>
                  <input 
                    type="text" 
                    value={seoTitle} 
                    onChange={(e) => setSeoTitle(e.target.value)} 
                    maxLength={70} 
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                  />
                  <p className="text-[10px] text-gray-500 mt-1">{seoTitle.length} / 70</p>
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">الوصف (Meta description)</label>
                  <textarea 
                    value={seoDesc} 
                    onChange={(e) => setSeoDesc(e.target.value)} 
                    maxLength={320} 
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none h-20 resize-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                  ></textarea>
                  <p className="text-[10px] text-gray-500 mt-1">{seoDesc.length} / 320</p>
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1.5">الرابط (URL handle)</label>
                  <div className="flex items-center text-sm bg-gray-50 border border-gray-300 rounded-lg px-3 overflow-hidden" dir="ltr">
                    <span className="text-gray-500 whitespace-nowrap py-2">windeg.com/products/</span>
                    <input 
                      type="text" 
                      value={urlHandle} 
                      onChange={(e) => setUrlHandle(e.target.value.toLowerCase().replace(/\s+/g, '-'))} 
                      className="bg-transparent text-[#202223] outline-none flex-1 py-2 w-full min-w-0" 
                    />
                  </div>
                </div>
              </div>
            </div>

          </div>

          <div className="space-y-6 lg:sticky lg:top-6">
            
            <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm">
              <label className="block text-sm font-bold text-[#202223] mb-3">حالة المنتج (Status)</label>
              <select 
                name="status" 
                value={productData.status} 
                onChange={handleProductChange} 
                className="w-full bg-white border border-gray-300 px-4 py-2.5 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223] cursor-pointer"
              >
                <option value="Active">نشط (Active)</option>
                <option value="Draft">مسودة (Draft)</option>
              </select>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden flex flex-col max-h-[500px]">
              <div className="p-4 border-b border-gray-200 bg-gray-50">
                <h3 className="text-sm font-bold text-[#202223]">أقسام المتجر (Collections)</h3>
                <p className="text-[10px] text-gray-500 mt-1">اختر الأقسام التي سيظهر فيها المنتج.</p>
              </div>
              
              <div className="p-2 overflow-y-auto custom-scrollbar flex-1">
                {availableCollections.length > 0 ? (
                  <div className="space-y-1">
                    {availableCollections.map((col) => {
                      const isChecked = (productData.selectedCollections || []).includes(col.slug);
                      return (
                        <label 
                          key={col.id} 
                          className={`flex items-start gap-3 p-3 rounded-lg cursor-pointer transition-colors ${isChecked ? 'bg-green-50' : 'hover:bg-gray-50'}`}
                        >
                          <div className="pt-0.5">
                            <input 
                              type="checkbox" 
                              checked={isChecked} 
                              onChange={() => handleCollectionToggle(col.slug)} 
                              className="w-4 h-4 text-[#008060] border-gray-300 rounded focus:ring-[#008060] cursor-pointer" 
                            />
                          </div>
                          <div className="flex flex-col flex-1">
                            <span className={`text-sm font-bold ${isChecked ? 'text-[#008060]' : 'text-[#202223]'}`}>{col.name}</span>
                            <span className="text-[10px] text-gray-500" dir="ltr">{col.slug}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-6 text-center text-xs text-gray-500">جاري تحميل الأقسام...</div>
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-[#202223] mb-1">التنظيم (Organization)</h3>
              <div>
                <label className="block text-xs text-gray-600 mb-1.5">
                  نوع المنتج (Product Type) <span className="text-red-500">*</span>
                </label>
                {/* 🔥 Phase 7: Dropdown إلزامي بدل حقل نصي حر — القيمة المخزَّنة هي
                    الـ slug الثابت من نفس مصدر Collections الموجود بالفعل (availableCollections)،
                    وليس تصنيفاً جديداً منفصلاً. لا كتابة يدوية، لا قيم مكررة، لا اختلاف إملائي. */}
                <select
                  name="productType"
                  value={productData.productType}
                  onChange={handleProductChange}
                  required
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                >
                  <option value="">-- اختر نوع المنتج --</option>
                  {availableCollections
                    .filter((col) => col.slug && !GENERIC_COLLECTIONS.has(col.slug))
                    .slice()
                    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"))
                    .map((col) => (
                      <option key={col.slug} value={col.slug}>{col.name}</option>
                    ))}
                </select>
              </div>
                           <div>
                <label className="block text-xs text-gray-600 mb-1.5">الجنس (Gender)</label>
                <select
                  name="gender"
                  value={productData.gender}
                  onChange={handleProductChange}
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                >
                  <option value="">-- غير محدد --</option>
                  <option value="male">رجالي (Male)</option>
                  <option value="female">نسائي (Female)</option>
                  <option value="unisex">للجنسين (Unisex)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-gray-600 mb-1.5">الفئة العمرية (Age Group)</label>
                <select
                  name="ageGroup"
                  value={productData.ageGroup}
                  onChange={handleProductChange}
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                >
                  <option value="">-- غير محدد --</option>
                  <option value="adult">بالغ (Adult)</option>
                  <option value="teen">مراهق (Teen)</option>
                  <option value="kids">أطفال (Kids)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-gray-600 mb-1.5">الخامة (Material)</label>
                <input
                  type="text"
                  name="material"
                  value={productData.material}
                  onChange={handleProductChange}
                  placeholder="مثال: قطن، بوليستر، صوف"
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                />
              </div>

              <div>
                <label className="block text-xs text-gray-600 mb-1.5">النقشة / التصميم (Pattern)</label>
                <input
                  type="text"
                  name="pattern"
                  value={productData.pattern}
                  onChange={handleProductChange}
                  placeholder="مثال: سادة، مخطط، مموه"
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                />
              </div>

              <div>
                <label className="block text-xs text-gray-600 mb-1.5">المورد (Vendor)</label>
                <input 
                  type="text" 
                  name="vendor" 
                  value={productData.vendor} 
                  onChange={handleProductChange} 
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                />
              </div>
              <div>
                <label className="block text-xs text-gray-600 mb-1.5">العلامات (Tags - مفصولة بفاصلة)</label>
                <input 
                  type="text" 
                  name="tags" 
                  value={productData.tags} 
                  onChange={handleProductChange} 
                  placeholder="صيفي، جديد" 
                  className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]" 
                />
              </div>
            </div>

          </div>
        </div>

        <div className={`grid-cols-1 lg:grid-cols-2 gap-6 relative items-start ${activeTab === 'advanced' ? 'grid' : 'hidden'}`}>
          
          <div className="space-y-6">

            {/* ══ Bundle Widget ══ */}
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm col-span-1 lg:col-span-2">
              <h3 className="text-base font-black text-[#1A1A1A] mb-1 flex items-center gap-2">
                <div className="w-1 h-4 bg-[#d93025] rounded-full"></div>
                Bundle — منتجات يتم شراؤها معاً
              </h3>
              <p className="text-xs text-gray-400 mb-5">المنتجات المختارة هنا هتظهر في ويدجت البنج أسفل زر "أضف للسلة".</p>

              <div className="grid grid-cols-2 gap-4 mb-5 p-4 bg-gray-50 rounded-xl border border-gray-200">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">عنوان الباقة</label>
                  <input
                    type="text"
                    name="bundleTitle"
                    value={metafields.bundleTitle}
                    onChange={handleMetafieldChange}
                    placeholder="منتجات يتم شراؤها معاً"
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">عنوان فرعي (اختياري)</label>
                  <input
                    type="text"
                    name="bundleSubtitle"
                    value={metafields.bundleSubtitle}
                    onChange={handleMetafieldChange}
                    placeholder="مثال: وفّر أكتر لما تشتري مع بعض"
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">نسبة الخصم على المنتجات المقترحة (%)</label>
                  <input
                    type="number"
                    name="bundleDiscount"
                    value={metafields.bundleDiscount}
                    onChange={handleMetafieldChange}
                    min="0" max="100"
                    placeholder="0"
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">0 = بدون خصم</p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1.5">حد الشحن المجاني (بالجنيه)</label>
                  <input
                    type="number"
                    name="bundleFreeShipping"
                    value={metafields.bundleFreeShipping}
                    onChange={handleMetafieldChange}
                    min="0"
                    placeholder="1850"
                    className="w-full bg-white border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] focus:ring-1 focus:ring-[#008060] text-[#202223]"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">0 = شحن مجاني دائماً</p>
                </div>
              </div>

              <label className="block text-xs font-bold text-gray-600 mb-2">فلتر حسب القسم:</label>
              <select
                value={crossSellFilter}
                onChange={(e) => setCrossSellFilter(e.target.value)}
                className="w-full bg-gray-50 border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] mb-3"
              >
                <option value="all">كل المنتجات</option>
                {availableCollections.map(c => <option key={c.id} value={c.slug}>{c.name}</option>)}
              </select>

              <div className="max-h-64 overflow-y-auto custom-scrollbar border border-gray-200 rounded-lg p-2 bg-gray-50 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {availableProducts
                  .filter(p => p.id !== productId)
                  .filter(p => crossSellFilter === 'all' || (p.collections || []).some(c => c === crossSellFilter || c === `/${crossSellFilter}`))
                  .map(prod => {
                    const handle = prod.seo?.handle || prod.id;
                    const isSelected = (metafields.bundleProducts || "").split(',').map(s => s.trim()).filter(Boolean).includes(handle);
                    return (
                      <label key={prod.id} className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${isSelected ? 'bg-red-50 border-red-400 shadow-sm' : 'bg-white border-gray-200 hover:bg-gray-100'}`}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleDynamicCrossSellToggle(handle, 'bundleProducts')}
                          className="w-4 h-4 text-[#d93025] rounded cursor-pointer"
                        />
                        {prod.images?.[0]
                          ? <img src={prod.images[0]} className="w-8 h-8 rounded object-cover border border-gray-200" alt="" />
                          : <div className="w-8 h-8 bg-gray-200 rounded" />
                        }
                        <div className="flex flex-col flex-1 min-w-0">
                          <span className="text-xs font-bold line-clamp-1 text-[#1a1a1a]">{prod.title}</span>
                          <span className="text-[10px] text-gray-400" dir="ltr">{handle}</span>
                        </div>
                      </label>
                    );
                  })
                }
              </div>

              <p className="text-[10px] text-gray-400 mt-3">الـ handles المحددة (يمكنك التعديل اليدوي):</p>
              <textarea
                name="bundleProducts"
                value={metafields.bundleProducts}
                onChange={handleMetafieldChange}
                rows="2"
                placeholder="product-handle-1, product-handle-2"
                className="w-full mt-1 bg-white border border-gray-300 px-3 py-2 rounded-lg text-xs focus:border-[#008060] outline-none text-[#1A1A1A] resize-none"
              />
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
              <h3 className="text-base font-black text-[#1A1A1A] mb-4 flex items-center gap-2">
                <div className="w-1 h-4 bg-[#F5C518] rounded-full"></div> منتجات مقترحة داخل السلة (Cart Cross-sell)
              </h3>
              <div className="mb-4">
                <label className="block text-xs font-bold text-gray-600 mb-2">اختر القسم لفلترة المنتجات:</label>
                <select 
                  value={crossSellFilter}
                  onChange={(e) => setCrossSellFilter(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] mb-3"
                >
                  <option value="all">كل المنتجات</option>
                  {availableCollections.map(c => <option key={c.id} value={c.slug}>{c.name}</option>)}
                </select>
                
                <div className="max-h-52 overflow-y-auto custom-scrollbar border border-gray-200 rounded-lg p-2 bg-gray-50 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {availableProducts
                    .filter(p => p.id !== productId) // 🔥 استبعاد المنتج الحالي (تعديل الخطأ هنا)
                    .filter(p => crossSellFilter === 'all' || (p.collections || []).some(c => c === crossSellFilter || c === `/${crossSellFilter}`))
                    .map(prod => {
                      const handle = prod.seo?.handle || prod.id;
                      const isSelected = (metafields.cartCrossSellHandles || "").split(',').map(s=>s.trim()).includes(handle);
                      return (
                        <label key={prod.id} className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${isSelected ? 'bg-green-50 border-green-500 shadow-sm' : 'bg-white border-gray-200 hover:bg-gray-100'}`}>
                           <input type="checkbox" checked={isSelected} onChange={() => handleDynamicCrossSellToggle(handle, 'cartCrossSellHandles')} className="w-4 h-4 text-[#008060] rounded cursor-pointer" />
                           {prod.images && prod.images[0] ? <img src={prod.images[0]} className="w-8 h-8 rounded object-cover border border-gray-200" alt=""/> : <div className="w-8 h-8 bg-gray-200 rounded"></div>}
                           <span className="text-xs font-bold line-clamp-1 flex-1 text-[#1a1a1a]">{prod.title}</span>
                        </label>
                      )
                  })}
                </div>
                <p className="text-[10px] text-gray-400 mt-2">الروابط المحددة حالياً (يمكنك التعديل اليدوي):</p>
                <textarea 
                  name="cartCrossSellHandles"
                  value={metafields.cartCrossSellHandles}
                  onChange={handleMetafieldChange}
                  rows="2"
                  className="w-full mt-1 bg-white border border-gray-300 px-3 py-2 rounded-lg text-xs focus:border-[#008060] outline-none text-[#1A1A1A] resize-none" 
                ></textarea>
              </div>
            </div>

          </div>

          <div className="space-y-6">
            
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
              <div className="flex justify-between items-center mb-4">
                 <h3 className="text-base font-black text-[#1A1A1A] flex items-center gap-2">
                   <div className="w-1 h-4 bg-[#F5C518] rounded-full"></div> منتجات "قد يعجبك" المخصصة
                 </h3>
                 <div className="flex items-center gap-2">
                  <input 
                    type="checkbox" id="hideRelatedSection"
                    checked={metafields.hideRelatedSection === "Yes"}
                    onChange={(e) => handleMetafieldChange({ target: { name: 'hideRelatedSection', value: e.target.checked ? "Yes" : "No" }})}
                    className="w-4 h-4 text-red-600 rounded cursor-pointer"
                  />
                  <label htmlFor="hideRelatedSection" className="text-[10px] font-bold text-red-600 cursor-pointer">إخفاء القسم تماماً</label>
                </div>
              </div>
              
              <div className="mb-4 opacity-100 transition-opacity" style={{ opacity: metafields.hideRelatedSection === "Yes" ? 0.5 : 1 }}>
                <label className="block text-xs font-bold text-gray-600 mb-2">اختر القسم لفلترة المنتجات:</label>
                <select 
                  value={crossSellFilter}
                  onChange={(e) => setCrossSellFilter(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] mb-3"
                  disabled={metafields.hideRelatedSection === "Yes"}
                >
                  <option value="all">كل المنتجات</option>
                  {availableCollections.map(c => <option key={c.id} value={c.slug}>{c.name}</option>)}
                </select>
                
                <div className="max-h-52 overflow-y-auto custom-scrollbar border border-gray-200 rounded-lg p-2 bg-gray-50 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {availableProducts
                    .filter(p => p.id !== productId) // 🔥 استبعاد المنتج الحالي (تعديل الخطأ هنا)
                    .filter(p => crossSellFilter === 'all' || (p.collections || []).some(c => c === crossSellFilter || c === `/${crossSellFilter}`))
                    .map(prod => {
                      const handle = prod.seo?.handle || prod.id;
                      const isSelected = (metafields.pageCrossSellHandles || "").split(',').map(s=>s.trim()).includes(handle);
                      return (
                        <label key={prod.id} className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${isSelected ? 'bg-green-50 border-green-500 shadow-sm' : 'bg-white border-gray-200 hover:bg-gray-100'}`}>
                           <input disabled={metafields.hideRelatedSection === "Yes"} type="checkbox" checked={isSelected} onChange={() => handleDynamicCrossSellToggle(handle, 'pageCrossSellHandles')} className="w-4 h-4 text-[#008060] rounded cursor-pointer" />
                           {prod.images && prod.images[0] ? <img src={prod.images[0]} className="w-8 h-8 rounded object-cover border border-gray-200" alt=""/> : <div className="w-8 h-8 bg-gray-200 rounded"></div>}
                           <span className="text-xs font-bold line-clamp-1 flex-1 text-[#1a1a1a]">{prod.title}</span>
                        </label>
                      )
                  })}
                </div>
                <p className="text-[10px] text-gray-400 mt-2">الروابط المحددة حالياً (يمكنك التعديل اليدوي):</p>
                <textarea 
                  name="pageCrossSellHandles"
                  value={metafields.pageCrossSellHandles}
                  onChange={handleMetafieldChange}
                  rows="2"
                  disabled={metafields.hideRelatedSection === "Yes"}
                  className="w-full mt-1 bg-white border border-gray-300 px-3 py-2 rounded-lg text-xs focus:border-[#008060] outline-none text-[#1A1A1A] resize-none" 
                ></textarea>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
              <h3 className="text-base font-black text-[#1A1A1A] mb-1 flex items-center gap-2">
                <div className="w-1 h-4 bg-[#F5C518] rounded-full"></div> منتجات إيميل تأكيد الطلب
              </h3>
              <p className="text-[11px] text-gray-400 mb-4">
                تظهر في قسم «قد يعجبك أيضاً» داخل إيميل تأكيد الطلب لهذا المنتج — حتى 6 منتجات بالترتيب.
                لو مافيش اختيار، بيتم استخدام المنتجات الافتراضية من صفحة العروض والخصومات.
              </p>
              <EmailRecommendationPicker
                products={availableProducts.filter((p) => p.id !== productId)}
                value={metafields.emailRecommendationHandles || ""}
                onChange={(next) => setMetafields((prev) => ({ ...prev, emailRecommendationHandles: next }))}
              />
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
              <h3 className="text-base font-black text-[#1A1A1A] mb-4 flex items-center gap-2">
                <div className="w-1 h-4 bg-[#F5C518] rounded-full"></div> بلوك HTML مخصص (Custom Block)
              </h3>
              
              <div className="mb-4">
                <label className="block text-xs font-bold text-gray-600 mb-2">أين تريد عرض هذا الكود؟</label>
                <select 
                  name="customHtmlPosition"
                  value={metafields.customHtmlPosition}
                  onChange={handleMetafieldChange}
                  className="w-full bg-gray-50 border border-gray-300 px-4 py-2.5 rounded-lg text-sm focus:border-[#008060] focus:ring-1 focus:ring-[#008060] outline-none text-[#1A1A1A] cursor-pointer"
                >
                  <option value="below_cart">أسفل زر "أضف للسلة" مباشرة</option>
                  <option value="above_title">أعلى عنوان المنتج</option>
                  <option value="below_description">أسفل وصف المنتج</option>
                  <option value="bottom_page">في أسفل الصفحة (قبل الفوتر)</option>
                </select>
              </div>

             <div>
                <label className="block text-xs font-bold text-gray-600 mb-2">الكود البرمجي (للفيديوهات، بنرات الثقة... الخ)</label>
                <textarea 
                  name="customHtmlSnippet"
                  value={metafields.customHtmlSnippet}
                  onChange={handleMetafieldChange}
                  rows="6"
                  placeholder="<div class='custom-banner'><img src='...' /></div>" 
                  className="w-full bg-[#1A1A1A] text-green-400 font-mono border border-gray-300 px-4 py-4 rounded-lg text-xs focus:border-[#008060] focus:ring-1 focus:ring-[#008060] outline-none resize-y"
                  dir="ltr"
                ></textarea>
              </div>

              {/* Product Picker للكود المخصص */}
              <div className="mt-5 pt-5 border-t border-gray-200">
                <label className="block text-xs font-bold text-gray-600 mb-2">
                  منتجات مرتبطة بهذا الكود
                  <span className="text-gray-400 font-normal mr-1">(اختياري — للكودات اللي بتحتاج منتجات محددة)</span>
                </label>

                {/* فلتر */}
                <select
                  value={crossSellFilter}
                  onChange={(e) => setCrossSellFilter(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-300 px-3 py-2 rounded-lg text-sm outline-none focus:border-[#008060] mb-3"
                >
                  <option value="all">كل المنتجات</option>
                  {availableCollections.map(c => (
                    <option key={c.id} value={c.slug}>{c.name}</option>
                  ))}
                </select>

                {/* قائمة المنتجات */}
                <div className="max-h-52 overflow-y-auto custom-scrollbar border border-gray-200 rounded-lg p-2 bg-gray-50 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {availableProducts
                    .filter(p => p.id !== productId)
                    .filter(p =>
                      crossSellFilter === 'all' ||
                      (p.collections || []).some(c => c === crossSellFilter || c === `/${crossSellFilter}`)
                    )
                    .map(prod => {
                      const handle = prod.seo?.handle || prod.id;
                      const isSelected = (metafields.customHtmlProducts || "")
                        .split(',').map(s => s.trim()).includes(handle);
                      return (
                        <label
                          key={prod.id}
                          className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${
                            isSelected ? 'bg-green-50 border-green-500 shadow-sm' : 'bg-white border-gray-200 hover:bg-gray-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleDynamicCrossSellToggle(handle, 'customHtmlProducts')}
                            className="w-4 h-4 text-[#008060] rounded cursor-pointer"
                          />
                          {prod.images?.[0]
                            ? <img src={prod.images[0]} className="w-8 h-8 rounded object-cover border border-gray-200" alt="" />
                            : <div className="w-8 h-8 bg-gray-200 rounded" />
                          }
                          <div className="flex flex-col flex-1 min-w-0">
                            <span className="text-xs font-bold line-clamp-1 text-[#1a1a1a]">{prod.title}</span>
                            <span className="text-[10px] text-gray-400" dir="ltr">{handle}</span>
                          </div>
                        </label>
                      );
                    })
                  }
                </div>

                {/* عرض الـ handles المختارة + تعديل يدوي */}
                <p className="text-[10px] text-gray-400 mt-2">الـ handles المحددة (يمكنك التعديل اليدوي):</p>
                <textarea
                  name="customHtmlProducts"
                  value={metafields.customHtmlProducts}
                  onChange={handleMetafieldChange}
                  rows="2"
                  className="w-full mt-1 bg-white border border-gray-300 px-3 py-2 rounded-lg text-xs focus:border-[#008060] outline-none text-[#1A1A1A] resize-none"
                />
              </div>
                </div>

          </div>
        </div>
      </div>

      <datalist id="csv-collections">
        {csvCollections.map(c => <option key={c} value={c} />)}
      </datalist>
      <datalist id="csv-types">
        {csvTypes.map(t => <option key={t} value={t} />)}
      </datalist>
      <datalist id="csv-colors">
        {csvColors.map(c => <option key={c} value={c} />)}
      </datalist>
      <datalist id="csv-sizes">
        {csvSizes.map(s => <option key={s} value={s} />)}
      </datalist>
      <datalist id="csv-option-names">
        <option value="Color" /><option value="Size" />
      </datalist>

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #d2d5d8; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #a6aab0; }
        input[type="number"]::-webkit-inner-spin-button, input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}

export default function CreateProductPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#f4f6f8] flex flex-col items-center justify-center text-[#202223] gap-4">
        <Loader2 className="animate-spin text-[#008060]" size={50} />
        <h2 className="text-sm font-bold text-gray-500">جاري تهيئة نظام إدارة المنتجات...</h2>
      </div>
    }>
      <CreateProductForm />
    </Suspense>
  );
}
