import React, { useEffect, useMemo, useState } from "react";
import CustomerRecords from "./CustomerRecords.jsx";
import WorkCompletionPage from "./WorkCompletionPage.jsx";
import PDFCompressor from "./PDFCompressor.jsx";
import ImageToPDF from "./ImageToPDF.jsx";
import ScannerPDF from "./ScannerPDF.jsx";
import { createWorker } from "tesseract.js";
import jsPDF from "jspdf";
import { PDFDocument } from "pdf-lib";
import { generateModelAgreement } from "./lib/generate-modelaggrement.ts";
import { generateWCR } from "./lib/generate-wcr.ts";
import { generateDCR } from "./lib/generate-dcr.ts";
import { AGREEMENT_PAGES } from "./agreementContent.js";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).toString();

const fileToDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ""));
  reader.onerror = () => reject(new Error("Could not read Aadhaar image."));
  reader.readAsDataURL(file);
});

const flattenPdfForPrint = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  let output = null;

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const scale = 1.25;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Could not prepare the print-style PDF page.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;

      const image = canvas.toDataURL("image/jpeg", 0.62);
      const pageWidth = viewport.width / scale;
      const pageHeight = viewport.height / scale;
      if (!output) {
        output = new jsPDF({ orientation: pageWidth > pageHeight ? "landscape" : "portrait", unit: "pt", format: [pageWidth, pageHeight], compress: true });
      } else {
        output.addPage([pageWidth, pageHeight], pageWidth > pageHeight ? "landscape" : "portrait");
      }
      output.addImage(image, "JPEG", 0, 0, pageWidth, pageHeight, undefined, "FAST");
      canvas.width = 1;
      canvas.height = 1;
    }
  } finally {
    await loadingTask.destroy();
  }

  return output ? output.output("blob") : blob;
};

const emails = ["tejaswinisolarenergy@gmail.com", "tejaswinisolarpune@gmail.com"];
const initial = {
  consumerName:"", consumerNumber:"", customerMobile:"", address:"", pincode:"",
  sanctionedCapacity:"", proposedCapacity:"", existingCapacity:"", district:"Dhule",
  applicationDate:"", totalCost:"", moduleManufacturer:"Waaree", moduleWattage:"",
  numberOfModules:"", moduleModelNumber:"", inverterMake:"PV Blink", inverterModel:"", inverterCapacity:"",
  installationDate:todayISO(), installerName:"Tejaswini Sales", companyName:"TEJASWINI SALES",
  vendorName:"TEJASWINI SALES", email:emails[0], installerPhone:"9765312906",
};
function fieldMap(input) {
  // Use OCR word coordinates when available: portal labels and values often sit in separate columns.
  const data = typeof input === "string" ? null : input;
  const text = typeof input === "string" ? input : (input?.text || "");
  const lines = String(text || "").split(/\r?\n/).map(s => s.replace(/[|]+/g, " ").trim()).filter(Boolean);
  const words = (data?.words || []).filter(w => w.text && w.bbox && Number.isFinite(w.bbox.x0) && Number.isFinite(w.bbox.y0));
  const rows = [];
  for (const w of [...words].sort((a,b) => ((a.bbox.y0+a.bbox.y1)/2)-((b.bbox.y0+b.bbox.y1)/2) || a.bbox.x0-b.bbox.x0)) {
    const cy=(w.bbox.y0+w.bbox.y1)/2;
    let row=rows.find(r=>Math.abs(r.cy-cy)<=Math.max(24,(w.bbox.y1-w.bbox.y0)*1.2));
    if(!row){row={cy,words:[]};rows.push(row);} row.words.push(w);
  }
  rows.forEach(r=>r.words.sort((a,b)=>a.bbox.x0-b.bbox.x0));
  const norm = s => String(s||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const fromRightOfLabel = (labelPatterns, valueValidator, options={}) => {
    for(const row of rows){
      const full=row.words.map(w=>w.text).join(" ");
      const nfull=norm(full);
      const matched=labelPatterns.some(p=>p.test(nfull));
      if(!matched) continue;
      // Find the last word belonging to the label, then only consider words to its right.
      let endX=-1;
      for(let i=0;i<row.words.length;i++){
        const upto=norm(row.words.slice(0,i+1).map(w=>w.text).join(" "));
        if(labelPatterns.some(p=>p.test(upto))) endX=Math.max(endX,row.words[i].bbox.x1);
      }
      if(endX<0) continue;
      const candidate=row.words.filter(w=>w.bbox.x0>=endX-1).map(w=>w.text).join(" ").replace(/^[:：=-]+/,"").trim();
      const value=valueValidator(candidate);
      if(value) return value;
    }
    return "";
  };
  const clean = (s) => String(s || "").replace(/^\s*[:：=\-–]+\s*/, "").replace(/\s+/g, " ").trim();
  const getAfter = (patterns) => {
    for (let i = 0; i < lines.length; i++) {
      for (const re of patterns) {
        const m = lines[i].match(re);
        if (!m) continue;
        let v = clean(lines[i].slice(m.index + m[0].length));
        if (!v && lines[i + 1] && !/^(?:division\s*name|district|category\s*name|name\s*as\s*per|existing\s*installed|scheme\s*name|bank|ifsc|account\s*(?:no|number))/i.test(lines[i + 1])) v = clean(lines[i + 1]);
        if (v) return v;
      }
    }
    return "";
  };
  // Cut off common portal labels/metadata, including the PM Surya Ghar scheme title.
  const stopAtMeta = (s) => clean(s).split(/\b(?:division\s*name|name\s*as\s*per|category\s*name|dcr\s*category(?:\s*type)?|existing\s*installed\s*capacity|district\s*:|pincode\s*:|pin\s*code\s*:|scheme\s*name\s*:|pm\s*surya\s*ghar|muft\s*bijli\s*yojana|bank\s*(?:name|details)?|ifsc\s*code|account\s*(?:no|number)|consumer\s*account\s*number|mobile\s*(?:number|no\.?))/i)[0].trim();
  const namePatterns=[/full name of premises owner person/,/customer premises owner name/,/premises owner name/];
  const name = fromRightOfLabel(namePatterns, v=>stopAtMeta(v)) || stopAtMeta(getAfter([/full\s*name\s*of\s*premises\s*owner\s*person\s*:?/i, /customer\s*\/\s*premises\s*owner\s*name\s*:?/i, /premises\s*owner\s*name\s*:?/i]));
  const addressPatterns=[/address of premises for installation/,/installation address/];
  const address = stopAtMeta(fromRightOfLabel(addressPatterns, v=>stopAtMeta(v)) || getAfter([/address\s*of\s*premises\s*for\s*installation\s*:?/i, /installation\s*address\s*:?/i]));

  // MSEDCL consumer numbers are numeric; never accept OCR-confused alphabetic strings like ogle78E3I082.
  const caPatterns=[/consumer account number ca no/,/consumer account number/,/consumer account no/,/ca no/];
  let caRaw = fromRightOfLabel(caPatterns, v=>v) || getAfter([/consumer\s*account\s*number\s*(?:\(\s*ca\s*no\.?\s*\))?\s*:?/i, /\bca\s*no\.?\s*:?/i, /consumer\s*number\s*:?/i]);
  const caDigits = (caRaw.match(/\d[\d\s-]{8,18}\d/) || [""])[0].replace(/\D/g, "");
  const ca = /^\d{10,15}$/.test(caDigits) ? caDigits : "";

  let mobileRaw = fromRightOfLabel([/customer mobile number/,/mobile number/,/^mobile$/], v=>v) || getAfter([/customer\s*mobile\s*(?:number)?\s*:?/i, /^\s*mobile(?:\s*(?:number|no\.?))?\s*:?/i]);
  const mobileMatch = mobileRaw.match(/(?:\+91[\s-]?)?[6-9]\d{9}\b/);
  const mobile = mobileMatch ? mobileMatch[0].replace(/^\+91[\s-]?/, "") : "";

  // Pincode: only a 6-digit value after its own label, or a standalone 6-digit token near address.
  let pinRaw = fromRightOfLabel([/^pincode$/,/^pin code$/], v=>v) || getAfter([/\b(?:pin\s*code|pincode)\s*:?/i]);
  let pincode = (pinRaw.match(/\b[1-9]\d{5}\b/) || [""])[0];
  if (!pincode) {
    const addressLine = getAfter([/address\s*of\s*premises\s*for\s*installation\s*:?/i, /installation\s*address\s*:?/i]);
    pincode = (addressLine.match(/\b[1-9]\d{5}\b/) || [""])[0];
  }

  const capacity = (patterns) => {
    const v = stopAtMeta(getAfter(patterns));
    const m = v.match(/^\s*(\d{1,2}(?:\.\d{1,3})?)/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 100) return String(n);
    }
    const compact = v.match(/^\s*([1-9])000\b/);
    return compact ? `${compact[1]}.000` : "";
  };
  const sanctioned = capacity([/sanctioned\s*load\s*\(?\s*kw\s*\)?\s*:?/i]);
  const proposed = capacity([/proposed\s*capacity\s*\(?\s*kwp\s*\)?\s*:?/i]);
  const costRaw = stopAtMeta(getAfter([/total\s*(?:installation\s*)?cost\s*\(?\s*(?:₹|rs\.?|inr)?\s*\)?\s*:?/i]));
  const totalCost = (costRaw.match(/^\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i) || [])[1]?.replace(/,/g, "") || "";
  const dateRaw = getAfter([/portal\s*application\s*date\s*:?/i, /application\s*(?:submission\s*)?date\s*:?/i]);
  const dateMatch = dateRaw.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\b/);
  const applicationDate = dateMatch?.[1] || "";
  const vendor = stopAtMeta(getAfter([/vendor\s*\/\s*company\s*name\s*:?/i, /name\s*of\s*vendor\s*:?/i, /^vendor\s*name\s*:?/i]));
  const result = { consumerName:name, consumerNumber:ca, customerMobile:mobile, address, pincode, sanctionedCapacity:sanctioned, proposedCapacity:proposed, totalCost, applicationDate, vendorName:vendor };
  return Object.fromEntries(Object.entries(result).filter(([k,v]) => v && !(k === "consumerName" && /division name|category name/i.test(v))));
}
async function readPdfText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
  const allLines = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const rows = [];
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const y = Math.round(item.transform?.[5] ?? 0);
      let row = rows.find(r => Math.abs(r.y - y) <= 3);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push({ x: item.transform?.[4] ?? 0, str: item.str.trim() });
    }
    rows.sort((a,b) => b.y-a.y);
    for (const row of rows) allLines.push(row.items.sort((a,b)=>a.x-b.x).map(i=>i.str).join(' '));
  }
  return allLines.join('\n');
}
function extractAcknowledgement(text) {
  const t = String(text || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ');
  const pick = (re) => { const m = t.match(re); return m?.[1]?.trim() || ''; };
  const cleanName = (s) => String(s || '')
    .replace(/\s+(?:Date\s*:|Mobile\s*No\.?|Email\s*ID|Consumer Account Number|Application Reference Number)\b[\s\S]*$/i, '')
    .replace(/\s+/g, ' ').replace(/^[\s:.-]+|[\s:.-]+$/g, '').trim();

  // Prefer the table's explicit "Name of Applicant" row, but also support the
  // acknowledgement header ("Sh/Smt Vasant Baburao Chaudhari").
  let name = cleanName(pick(/Name\s+of\s+Applicant\s+([A-Za-z][A-Za-z .'-]{2,}?)(?=\s+(?:Mobile\s*No\.?|Email\s*ID|Consumer Account Number|Category of Consumer|Contract Demand|Applied Roof Top|Address of Premises)|$)/i));
  if (!name) {
    name = cleanName(pick(/Sh\s*\/?\s*Smt\.?\s+([A-Za-z][A-Za-z .'-]{2,}?)(?=\s+Date\s*:|\s+1\.\s*Your application|\s+Application Reference Number|$)/i));
  }
  if (!name) {
    const idx = t.search(/Name\s+of\s+Applicant/i);
    if (idx >= 0) {
      const tail = t.slice(idx).replace(/^Name\s+of\s+Applicant/i, '');
      const m = tail.match(/([A-Za-z][A-Za-z .'-]{2,}?)(?=\s+(?:Mobile|Email|Consumer|Category|Contract|Applied|Address)|$)/i);
      if (m) name = cleanName(m[1]);
    }
  }

  const mobile = pick(/Mobile\s*No\.?\s*[:\-]?\s*([6-9]\d{9})\b/i);

  // MSEDCL CA number in this acknowledgement is a 12-digit number. Capture
  // the first contiguous numeric token after the exact Discom label, not
  // neighbouring row digits or bank account details.
  let consumerNumber = '';
  const caLabel = /Consumer\s+Account\s+Number\s+in\s+Discom/i.exec(t);
  if (caLabel) {
    const tail = t.slice(caLabel.index + caLabel[0].length, caLabel.index + caLabel[0].length + 100);
    const candidates = tail.match(/\b\d{10,15}\b/g) || [];
    consumerNumber = candidates.find(v => v.length === 12) || candidates[0] || '';
  }

  const sanctionedCapacity = pick(/(?:Contract Demand\s*\/\s*Sanctioned Load in Discom|Sanctioned Load)\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?)\s*kW/i);
  const proposedCapacity = pick(/(?:Applied Roof Top Solar Capacity\s*\(in kWp\)|Applied Capacity)\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  const pincode = pick(/PIN\s*Code\s*:\s*([1-9]\d{5})/i);
  const district = pick(/District\s*:\s*([A-Za-z .'-]+?)(?=\s+(?:State\s*:|PIN\s*Code\s*:))/i);
  const applicationDate = pick(/Application Reference Number\s*\/\s*Date\s+[A-Z0-9-]+\s*\/\s*(\d{2}[-/]\d{2}[-/]\d{4})/i) || pick(/\bDate\s*:\s*(\d{2}[-/]\d{2}[-/]\d{4})/i);
  let address = pick(/Address of Premises for Installation\s*:?\s*([\s\S]*?)(?=\s+3\.\s*Your application|\s+Self-Declaration|$)/i);
  address = address.replace(/\s*(?:District\s*:|State\s*:|PIN\s*Code\s*:)[\s\S]*$/i, '').replace(/\s+/g,' ').replace(/[,:;\s]+$/,'').trim();
  const existingRaw = pick(/Already Installed Roof Top Solar Capacity\s*\(if\s*any\)\s*\(in kWp\)\s*(-|[0-9]+(?:\.[0-9]+)?)/i);
  const existingCapacity = existingRaw && existingRaw !== '-' ? existingRaw : '';
  return Object.fromEntries(Object.entries({
    consumerName:name,
    consumerNumber:/^\d{12}$/.test(consumerNumber)?consumerNumber:'',
    customerMobile:/^[6-9]\d{9}$/.test(mobile)?mobile:'',
    address,pincode,district,sanctionedCapacity,proposedCapacity,existingCapacity,applicationDate,vendorName:''
  }).filter(([k,v])=>v));
}

function todayISO() {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function Labeled({label,children}) { return <label className="field"><span>{label}</span>{children}</label>; }
function textValue(v) { return v == null ? "" : String(v); }

export default function App() {
  const [activePage,setActivePage] = useState("documents");
  const [records,setRecords] = useState(() => { try { return JSON.parse(localStorage.getItem("tejaswini-customer-records-v1") || "[]"); } catch { return []; } });
  const [currentRecordId,setCurrentRecordId] = useState(null);
  useEffect(() => { try { localStorage.setItem("tejaswini-customer-records-v1", JSON.stringify(records)); } catch { setStatus("Storage is full. Export records and remove old saved PDFs to continue."); } }, [records]);
  const saveCustomerRecord = () => {
    const name = String(form.consumerName || "").trim();
    const ca = String(form.consumerNumber || "").trim();
    if (!name && !ca) { setStatus("Enter at least customer name or CA number before saving."); return; }
    const now = new Date().toISOString();
    const id = currentRecordId || (ca ? records.find(r => r.consumerNumber === ca)?.id : null) || `cust-${Date.now()}`;
    const existing = records.find(r => r.id === id);
    const record = { ...(existing || {}), id, ...form, selectedCompanyMobile:selectedPhone, documents:existing?.documents || [], rtsPrepared:existing?.rtsPrepared || false, createdAt:existing?.createdAt || now, updatedAt:now };
    setRecords(prev => [record, ...prev.filter(r => r.id !== id)]);
    setCurrentRecordId(id); setStatus(existing ? "Customer record updated." : "Customer record saved.");
  };
  const loadCustomerRecord = (record) => {
    setForm(p => ({...initial, ...record}));
    if (record.selectedCompanyMobile) setSelectedPhone(record.selectedCompanyMobile);
    setCurrentRecordId(record.id); setActivePage("documents"); setStatus(`Editing record: ${record.consumerName || record.consumerNumber}. Make changes and press Save customer record.`);
    window.scrollTo({top:0,behavior:"smooth"});
  };
  const toggleRtsPrepared = (id) => setRecords(prev => prev.map(r => r.id === id ? {...r,rtsPrepared:!r.rtsPrepared,updatedAt:new Date().toISOString()} : r));
  const deleteCustomerRecord = (id) => { if (window.confirm("Delete this customer record and its saved PDFs?")) { setRecords(prev=>prev.filter(r=>r.id!==id)); if(currentRecordId===id)setCurrentRecordId(null); } };
  const exportRecords = () => { const blob=new Blob([JSON.stringify(records,null,2)],{type:"application/json"}); const url=URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download="tejaswini-customer-records.json"; a.click(); URL.revokeObjectURL(url); };
  const [form,setForm] = useState(initial);
  const [status,setStatus] = useState("");
  const [pdfPreview,setPdfPreview] = useState(null);
  const [ocrBusy,setOcrBusy] = useState(false);
  const [ocrText,setOcrText] = useState("");
  const [aadhaar,setAadhaar] = useState(null);
  const [aadhaarPreview,setAadhaarPreview] = useState("");
  const [vendorSignature,setVendorSignature] = useState(() => { try { return localStorage.getItem("tejaswini-vendor-signature-v1") || ""; } catch { return ""; } });
  useEffect(() => { try { if (vendorSignature) localStorage.setItem("tejaswini-vendor-signature-v1", vendorSignature); else localStorage.removeItem("tejaswini-vendor-signature-v1"); } catch { setStatus("Vendor signature could not be saved. Use a smaller image."); } }, [vendorSignature]);
  const [customPhone,setCustomPhone] = useState("");
  const [phones,setPhones] = useState([{label:"Dhule",number:"9765312906"},{label:"Pune",number:"8485056509"}]);
  const [selectedPhone,setSelectedPhone] = useState("9765312906");
  const inverterSizes = [1, 1.5, 2, 2.5, 3, 3.3, 4, 5, 6, 8, 10, 12, 15];
  const update = (key,value) => setForm(p => {
    const next = {...p, [key]: value};
    if (["moduleWattage","customWattage","numberOfModules"].includes(key)) {
      const wattage = Number(next.moduleWattage === "other" ? next.customWattage : next.moduleWattage);
      const count = Number(next.numberOfModules);
      if (wattage > 0 && count > 0) {
        const kw = wattage * count / 1000;
        const standard = inverterSizes.find(size => size >= kw) ?? Number(kw.toFixed(1));
        if (next.inverterCapacity !== "other") next.inverterCapacity = String(standard);
      } else {
        next.inverterCapacity = "";
      }
    }
    return next;
  });
  const onUpload = async (file) => {
    if (!file) return;
    setOcrBusy(true);
    try {
      let extracted = {};
      let text = '';
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        setStatus('Reading acknowledgement PDF text…');
        text = await readPdfText(file);
        setOcrText(text);
        extracted = extractAcknowledgement(text);
        if (!Object.keys(extracted).length) {
          setStatus('PDF opened, but expected acknowledgement labels were not found. Please check the PDF is the PM Surya Ghar acknowledgement.');
          return;
        }
      } else if (file.type.startsWith('image/')) {
        setStatus('Reading screenshot with OCR…');
        const worker = await createWorker('eng');
        const result = await worker.recognize(file, { tessedit_pageseg_mode: '6' });
        await worker.terminate();
        text = result.data.text || '';
        setOcrText(text);
        extracted = fieldMap(result.data);
      } else {
        setStatus('Please upload a PDF acknowledgement or PNG/JPG/WebP screenshot.');
        return;
      }
      setForm(p=>({...p,...extracted,installationDate:todayISO(),email:p.email || emails[0],installerPhone:selectedPhone}));
      setStatus(`Read complete. ${Object.keys(extracted).length} fields filled—please verify each field.`);
    } catch (e) {
      console.error(e);
      setStatus('Could not read this file. Try a text-based acknowledgement PDF or a clearer screenshot.');
    } finally { setOcrBusy(false); }
  };
  const onAadhaar = (file) => {
    if (!file) return;
    if (!["image/jpeg","image/png","application/pdf"].includes(file.type)) { setStatus("Aadhaar file must be JPG, PNG, or PDF."); return; }
    if (file.size > 8*1024*1024) { setStatus("Aadhaar file must be smaller than 8 MB."); return; }
    setAadhaar(file);
    if (file.type.startsWith("image/")) setAadhaarPreview(URL.createObjectURL(file)); else setAadhaarPreview("");
    setStatus("Aadhaar file selected. It stays in this browser session unless you choose to export it.");
  };
  const uploadSignature = async (file, type) => {
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) { setStatus("Signature must be PNG, JPG, or WebP."); return; }
    if (file.size > 2 * 1024 * 1024) { setStatus("Signature image must be smaller than 2 MB."); return; }
    try {
      const dataUrl = await fileToDataUrl(file);
      if (type === "vendor") setVendorSignature(dataUrl);
      else update("customerSignature", dataUrl);
      setStatus(type === "vendor" ? "Vendor signature saved in this browser for future customers." : "Customer signature added to this customer record.");
    } catch { setStatus("Could not read signature image. Please try another file."); }
  };
  const addPhone = () => {
    const n = customPhone.replace(/\D/g,"");
    if (!/^\d{10}$/.test(n)) { setStatus("Enter a valid 10-digit mobile number."); return; }
    if (phones.some(p=>p.number===n)) { setStatus("That mobile number is already listed."); return; }
    const next = [...phones,{label:"Custom",number:n}]; setPhones(next); setSelectedPhone(n); update("installerPhone",n); setCustomPhone(""); setStatus("Mobile number added.");
  };
  const hasValidPanelWattage = () => {
    const value = form.moduleWattage === "other" ? form.customWattage : form.moduleWattage;
    return Number(value) > 0;
  };
  const showPdfPreview = (blob, title, filename) => {
    if (!blob) throw new Error("The PDF could not be created.");
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || "");
      setRecords(prev => {
        const ca = String(form.consumerNumber || "").trim();
        const target = prev.find(r => r.id === currentRecordId) || (ca ? prev.find(r => r.consumerNumber === ca) : null);
        if (!target) return prev;
        const doc = { id: `doc-${Date.now()}`, title, filename, dataUrl, savedAt: new Date().toISOString() };
        return prev.map(r => r.id === target.id ? { ...r, documents: [...(r.documents || []).filter(d => d.filename !== filename), doc], updatedAt: new Date().toISOString() } : r);
      });
    };
    reader.readAsDataURL(blob);
    setPdfPreview(current => {
      if (current?.url) URL.revokeObjectURL(current.url);
      return { url: URL.createObjectURL(blob), title, filename, blob };
    });
  };
  const printModelAgreementInCorrectOrder = async () => {
    if (!pdfPreview?.blob || pdfPreview.title !== "Model Agreement") return;
    let printUrl = "";
    try {
      setStatus("Preparing Model Agreement for print order...");
      const sourcePdf = await PDFDocument.load(await pdfPreview.blob.arrayBuffer());
      const orderedPdf = await PDFDocument.create();
      const pageIndexes = sourcePdf.getPageIndices().reverse();
      const pages = await orderedPdf.copyPages(sourcePdf, pageIndexes);
      pages.forEach(page => orderedPdf.addPage(page));
      const bytes = await orderedPdf.save();
      printUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const printWindow = window.open(printUrl, "_blank");
      if (!printWindow) {
        URL.revokeObjectURL(printUrl);
        setStatus("Print window was blocked. Allow pop-ups for this website and try again.");
        return;
      }
      printWindow.addEventListener("load", () => {
        printWindow.focus();
        printWindow.print();
      }, { once: true });
      setStatus("Model Agreement opened with print order adjusted. Other documents remain unchanged.");
    } catch (error) {
      console.error("Could not prepare print order:", error);
      setStatus("Could not prepare the print-order copy. Use the normal PDF download instead.");
      if (printUrl) URL.revokeObjectURL(printUrl);
    }
  };
  const closePdfPreview = () => setPdfPreview(current => {
    if (current?.url) URL.revokeObjectURL(current.url);
    return null;
  });
  const requirePanelWattage = () => {
    if (hasValidPanelWattage()) return true;
    setStatus("Please select Panel Wattage (Wp) before continuing or downloading.");
    window.alert("Please select Panel Wattage (Wp) before continuing or downloading.");
    return false;
  };
  const saveFields = () => {
    if (!requirePanelWattage()) return;
    const blob = new Blob([JSON.stringify({...form, selectedCompanyMobile:selectedPhone},null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download="solar-customer-data.json"; a.click(); URL.revokeObjectURL(url);
  };
  const generatePdf = async (kind) => {
    if (!requirePanelWattage()) return;
    try {
      setStatus(`Generating ${kind} PDF...`);
      const clean = value => String(value ?? "").trim();
      if (kind === "model-agreement") {
        // Reuse the original Tejaswini Sales software's own Model Agreement generation/layout logic.
        const originalForm = {
          consumerName: clean(form.consumerName),
          consumerNumber: clean(form.consumerNumber),
          address: clean(form.address),
          companyName: clean(form.companyName || form.vendorName),
          installedCapacityRooftop: clean(form.proposedCapacity),
          moduleManufacturer: clean(form.moduleManufacturer === "Other" ? form.customModuleManufacturer : form.moduleManufacturer),
          numberOfModules: clean(form.numberOfModules),
          moduleWattage: clean(form.moduleWattage === "other" ? form.customWattage : form.moduleWattage),
          inverterMake: clean(form.inverterMake === "Other" ? form.customInverterMake : form.inverterMake),
          inverterCapacity: clean(form.inverterCapacity === "other" ? form.customInverterCapacity : form.inverterCapacity),
          totalCost: clean(form.totalCost),
          district: clean(form.district),
          agreementDate: clean(form.applicationDate),
          vendorName: clean(form.vendorName || form.companyName),
          customerSignature: form.customerSignature,
          customerSignature: form.customerSignature,
          companyStamp: vendorSignature,
          vendorSignature
        };
        const sourceBlob = await generateModelAgreement(originalForm, false);
        const blob = await flattenPdfForPrint(sourceBlob);
        showPdfPreview(blob, "Model Agreement", "model-agreement.pdf");
        setStatus("Model Agreement ready. Review the PDF preview before downloading or signing.");
        return;
      }
      const originalForm = {
        consumerName: clean(form.consumerName),
        consumerNumber: clean(form.consumerNumber),
        mobileNumber: clean(form.customerMobile),
        email: clean(form.email),
        address: clean(form.address),
        reArrangementType: "Net Metering Arrangement",
        reSource: "solar",
        sanctionedCapacity: clean(form.sanctionedCapacity),
        capacityType: "single phase",
        projectModel: "NA",
        installedCapacityRooftop: clean(form.proposedCapacity),
        installedCapacityTotal: clean(form.proposedCapacity),
        installedCapacityGround: "NA",
        installationDate: clean(form.installationDate),
        inverterCapacity: clean(form.inverterCapacity === "other" ? form.customInverterCapacity : form.inverterCapacity),
        inverterMake: clean(form.inverterMake === "Other" ? form.customInverterMake : form.inverterMake),
        numberOfModules: clean(form.numberOfModules),
        moduleCapacity: clean(form.moduleWattage === "other" ? form.customWattage : form.moduleWattage),
        category: clean(form.category || "Residential"),
        warrantyDetails: clean(form.warrantyDetails),
        sanctionNumber: clean(form.sanctionNumber),
        moduleManufacturer: clean(form.moduleManufacturer === "Other" ? form.customModuleManufacturer : form.moduleManufacturer),
        moduleWattage: clean(form.moduleWattage === "other" ? form.customWattage : form.moduleWattage),
        moduleSerialNumbers: [],
        inverterModel: clean(form.inverterModel),
        inverterRating: clean(form.inverterCapacity === "other" ? form.customInverterCapacity : form.inverterCapacity),
        chargeControllerType: "",
        earthingCount: "3",
        lightningArrester: "",
        manufacturingYear: "",
        aadharNumber: "",
        cellManufacturer: clean(form.moduleManufacturer === "Other" ? form.customModuleManufacturer : form.moduleManufacturer),
        cellGSTInvoice: "",
        cellGSTDate: "",
        installerName: clean(form.companyName || form.vendorName),
        installerDesignation: "",
        installerPhone: clean(form.companyPhone || ""),
        installerEmail: "",
        companyName: clean(form.companyName || form.vendorName),
        msedclOfficerName: "",
        msedclOfficerDesignation: "",
        msedclInspectionDate: "",
        agreementDate: clean(form.applicationDate),
        consumerAddress: clean(form.address),
        systemCapacity: clean(form.proposedCapacity),
        vendorName: clean(form.vendorName || form.companyName),
        msedclRepresentative: "",
        totalCost: clean(form.totalCost),
        district: clean(form.district),
        invertercapacity: clean(form.inverterCapacity === "other" ? form.customInverterCapacity : form.inverterCapacity),
        invertermanufacture: clean(form.inverterMake === "Other" ? form.customInverterMake : form.inverterMake),
        aadharImage: (kind === "wcr" && aadhaar && aadhaar.type.startsWith("image/")) ? await fileToDataUrl(aadhaar) : "",
        aadharNumber: "",
        customerSignature: form.customerSignature,
        companyStamp: vendorSignature,
        vendorSignature
      };
      if (kind === "annexure") {
        const sourceBlob = await generateDCR(originalForm, false);
        const blob = await flattenPdfForPrint(sourceBlob);
        showPdfPreview(blob, "Annexure-I", "Annexure-DCR.pdf");
        setStatus("Annexure-I ready. Review the PDF preview before downloading.");
        return;
      }
      if (kind === "wcr") {
        const sourceBlob = await generateWCR(originalForm, false);
        const blob = await flattenPdfForPrint(sourceBlob);
        showPdfPreview(blob, "Work Completion Report", "WCR.pdf");
        setStatus("Work Completion Report ready. Review the PDF preview before downloading.");
        return;
      }
    } catch (e) {
      console.error("PDF generation failed:", e);
      const message = e?.message || String(e);
      setStatus(`PDF generation failed: ${message}`);
      window.alert(`PDF generation failed: ${message}`);
    }
  };

  const capacity = useMemo(()=> {
    const w=Number(form.moduleWattage === "other" ? form.customWattage : form.moduleWattage), n=Number(form.numberOfModules);
    return w>0&&n>0 ? ((w*n)/1000).toFixed(3) : "";
  },[form.moduleWattage,form.customWattage,form.numberOfModules]);
  const input = (key,placeholder="",type="text") => <input type={type} value={form[key] ?? ""} placeholder={placeholder} onChange={e=>update(key,e.target.value)} />;
  if (activePage === "records") return <CustomerRecords records={records} onBack={() => setActivePage("documents")} onEdit={loadCustomerRecord} onDelete={deleteCustomerRecord} onToggleRts={toggleRtsPrepared} onExport={exportRecords} onOpenDocument={(doc) => { const w=window.open(); if(w){w.document.write(`<iframe src="${doc.dataUrl}" style="border:0;width:100%;height:100vh"></iframe>`);w.document.title=doc.title;} }} />;
  if (activePage === "compressor") return <PDFCompressor onBack={() => setActivePage("documents")} />;
  if (activePage === "image-to-pdf") return <ImageToPDF onBack={() => setActivePage("documents")} />;
  if (activePage === "scanner-pdf") return <ScannerPDF onBack={() => setActivePage("documents")} />;
  if (activePage === "wcr") return <WorkCompletionPage onBack={() => setActivePage("documents")} />;
  return <main className="shell homeShell">
    <header className="top"><div className="mark">TS</div><div className="brandTitle"><p className="eyebrow">TEJASWINI SALES</p><h1>Solar Document Studio</h1><p className="muted">Solar installation paperwork, organised.</p></div><div className="brandCredit"><span className="builtBy">BY <strong>NEXSA TECHNOLOGIES</strong></span><button className="secondary recordsHeaderButton" onClick={()=>setActivePage("records")}>▤ Customer records <span>{records.length}</span></button></div></header>
    <nav className="toolNav" aria-label="Document tools"><div className="toolNavIntro"><span>QUICK TOOLS</span><small>Choose a utility</small></div><div className="toolNavItems"><button onClick={()=>setActivePage("wcr")}><span className="toolGlyph">W</span>Work Completion Report</button><button onClick={()=>setActivePage("compressor")}><span className="toolGlyph">↓</span>PDF Compressor</button><button onClick={()=>setActivePage("image-to-pdf")}><span className="toolGlyph">▧</span>Image to PDF</button><button onClick={()=>setActivePage("scanner-pdf")}><span className="toolGlyph">▣</span>Scanner &amp; PDF</button></div></nav>
    <section className="intro introClean"><div><span className="introKicker">DOCUMENT WORKFLOW</span><h2>Prepare solar installation documents</h2><p>Upload the PM Surya Ghar acknowledgement, verify customer and equipment details, then generate the required documents.</p></div></section>
    {status && <div className="notice" role="status">{ocrBusy ? "◌ " : "ℹ "}{status}</div>}
    <section className="card">
      <div className="sectionHead"><div><span className="step">01</span><h2>Acknowledgement PDF or screenshot</h2></div><span className="muted">PDF text extraction preferred; verify every field.</span></div>
      <label className="upload" onDragEnter={e=>{e.preventDefault();e.stopPropagation();}} onDragOver={e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";}} onDrop={e=>{e.preventDefault();e.stopPropagation();const file=e.dataTransfer?.files?.[0];if(file)onUpload(file);}}><input type="file" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp" onChange={e=>onUpload(e.target.files?.[0])}/><span className="uploadIcon">↑</span><strong>{ocrBusy?"Reading file…":"Choose acknowledgement PDF or screenshot"}</strong><small>PDF, PNG, JPG or WebP · processed in your browser</small><small>Or drag and drop the file here</small></label>
      {ocrText && <details className="raw"><summary>View OCR text for troubleshooting</summary><pre>{ocrText}</pre></details>}
    </section>
    <details className="card settingsCard">
      <summary className="settingsSummary"><span><strong>Company contact settings</strong><small>Optional · default email and phone used in documents</small></span><span className="settingsToggle">＋</span></summary>
      <div className="settingsBody">
        <div className="grid two">
          <Labeled label="Company email"><select value={form.email} onChange={e=>update("email",e.target.value)}>{emails.map(e=><option key={e}>{e}</option>)}</select></Labeled>
          <Labeled label="Company mobile number"><select value={selectedPhone} onChange={e=>{setSelectedPhone(e.target.value);update("installerPhone",e.target.value)}}>{phones.map(p=><option key={p.number} value={p.number}>{p.number.replace(/(\d{5})(\d{5})/,"$1 $2")} — {p.label}</option>)}</select></Labeled>
        </div>
        <div className="addPhone"><input value={customPhone} onChange={e=>setCustomPhone(e.target.value)} inputMode="numeric" placeholder="Add another 10-digit mobile number"/><button className="secondary" onClick={addPhone}>＋ Add number</button></div>
        <div className="grid two signatureUploads">
          <Labeled label="Vendor signature (save once for all customers)"><input type="file" accept="image/png,image/jpeg" onChange={e=>uploadSignature(e.target.files?.[0], "vendor")}/></Labeled>
          <div>{vendorSignature && <><img src={vendorSignature} alt="Saved vendor signature" style={{maxWidth:"220px",maxHeight:"76px",objectFit:"contain",border:"1px solid #ddd",borderRadius:"8px",padding:"6px"}}/><button type="button" className="secondary" onClick={()=>{setVendorSignature("");setStatus("Saved vendor signature removed from this browser.");}}>Remove vendor signature</button></>}</div>
        </div>
      </div>
    </details>
    <section className="card">
      <div className="sectionHead"><div><span className="step">02</span><h2>Customer & portal details</h2></div><span className="muted">Review and correct OCR values.</span></div>
      <div className="grid two">
        <Labeled label="Customer / premises owner name">{input("consumerName","Full name")}</Labeled>
        <Labeled label="Consumer account number (CA No.)">{input("consumerNumber","Consumer number")}</Labeled>
        <Labeled label="Customer mobile number">{input("customerMobile","Customer mobile","tel")}</Labeled>
        <Labeled label="District">{input("district","District")}</Labeled>
        <Labeled label="Installation address"><textarea rows="3" value={form.address} onChange={e=>update("address",e.target.value)} placeholder="Full installation address"/></Labeled>
        <Labeled label="Pincode">{input("pincode","6-digit pincode")}</Labeled>
        <Labeled label="Sanctioned load (kW)">{input("sanctionedCapacity","e.g. 0.760")}</Labeled>
        <Labeled label="Proposed capacity (kWp)">{input("proposedCapacity","e.g. 4.000")}</Labeled>
        <Labeled label="Existing installed capacity (kWp)">{input("existingCapacity","e.g. 0.000")}</Labeled>
        <Labeled label="Total installation cost (₹)">{input("totalCost","e.g. 240000")}</Labeled>
        <Labeled label="Portal application date">{input("applicationDate","DD/MM/YYYY")}</Labeled>
        <Labeled label="Installation date">{input("installationDate","","date")}</Labeled>
        <Labeled label="Vendor / company name">{input("companyName","TEJASWINI SALES")}</Labeled>
      </div>
    </section>
    <section className="card">
      <div className="sectionHead"><div><span className="step">03</span><h2>Solar equipment</h2></div><span className="muted">Enter the equipment details as per the installed system.</span></div>
      <div className="grid two">
        <Labeled label="Panel manufacturer"><select value={form.moduleManufacturer} onChange={e=>update("moduleManufacturer",e.target.value)}><option>Waaree</option><option>Mundra Solar</option><option>Tata Power Solar</option><option>Other</option></select></Labeled>
        {form.moduleManufacturer==="Other" && <Labeled label="Custom panel brand">{input("customModuleManufacturer","Enter panel brand")}</Labeled>}
        <Labeled label="Panel wattage (Wp)"><select required value={form.moduleWattage} onChange={e=>update("moduleWattage",e.target.value)}><option value="">Select panel wattage</option>{[540,545,550,555,575,585,610,615].map(w=><option key={w} value={String(w)}>{w} W</option>)}<option value="other">Other — enter below</option></select></Labeled>
        {form.moduleWattage==="other" && <Labeled label="Custom wattage (Wp)">{input("customWattage","e.g. 600","number")}</Labeled>}
        <Labeled label="Number of panels">{input("numberOfModules","e.g. 7","number")}</Labeled>
        <Labeled label="ALMM Model Number">{input("moduleModelNumber","Model number")}</Labeled>
        <Labeled label="Calculated panel capacity (kWp)"><input value={capacity || "Enter wattage and quantity"} readOnly/></Labeled>
        <Labeled label="Inverter brand"><select value={form.inverterMake} onChange={e=>update("inverterMake",e.target.value)}><option>PV Blink</option><option>Waaree</option><option>XWatt</option><option>Polycab</option><option>Other</option></select></Labeled>
        {form.inverterMake==="Other" && <Labeled label="Custom inverter brand">{input("customInverterMake","Enter inverter brand")}</Labeled>}
        <Labeled label="Inverter model">{input("inverterModel","Model number")}</Labeled>
        <Labeled label="Inverter capacity (kW)"><select value={form.inverterCapacity} onChange={e=>update("inverterCapacity",e.target.value)}><option value="">Auto from panel capacity</option>{inverterSizes.map(size=><option key={size} value={String(size)}>{size} kW</option>)}<option value="other">Other — enter manually</option></select></Labeled>
        {form.inverterCapacity==="other" && <Labeled label="Custom inverter capacity (kW)">{input("customInverterCapacity","e.g. 7.5","number")}</Labeled>}
      </div>
    </section>
    <section className="card signatureCard">
      <div className="sectionHead"><div><span className="step">04</span><h2>Customer signature</h2></div><span className="muted">Upload separately for each customer.</span></div>
      <Labeled label="Customer signature (PNG / JPG)"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>uploadSignature(e.target.files?.[0], "customer")}/></Labeled>
      {form.customerSignature && <div style={{marginTop:12}}><img src={form.customerSignature} alt="Customer signature preview" style={{maxWidth:"240px",maxHeight:"90px",objectFit:"contain",border:"1px solid #ddd",borderRadius:"8px",padding:"6px"}}/><button type="button" className="secondary" onClick={()=>update("customerSignature","")}>Remove customer signature</button></div>}
    </section>
    <details className="card optionalCard">
      <summary className="settingsSummary"><span><strong>Optional: Aadhaar image for WCR</strong><small>{aadhaar ? "Selected: " + aadhaar.name : "Only needed when the report requires an Aadhaar image"}</small></span><span className="settingsToggle">＋</span></summary>
      <div className="settingsBody">
        <label className="upload compact" onDragEnter={e=>{e.preventDefault();e.stopPropagation();}} onDragOver={e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";}} onDrop={e=>{e.preventDefault();e.stopPropagation();const file=e.dataTransfer?.files?.[0];if(file)onAadhaar(file);}}><input type="file" accept="image/png,image/jpeg" onChange={e=>onAadhaar(e.target.files?.[0])}/><span className="uploadIcon">＋</span><strong>{aadhaar ? aadhaar.name : "Choose Aadhaar photo (JPG or PNG)"}</strong><small>Max 8 MB · appended after the WCR</small></label>
        {aadhaarPreview && <img className="aadhaarPreview" src={aadhaarPreview} alt="Aadhaar upload preview"/>}
      </div>
    </details>
    <section className="card">
      <div className="sectionHead"><div><span className="step">04</span><h2>Generate document drafts</h2></div></div>
      <p className="muted">These PDFs use the supplied Annexure-I, WCR and Model Agreement pages as templates. Review all filled values, placement and signature areas before official submission.</p>
      <div className="docGrid">
        <article className="doc"><span className="docNo">A</span><h3>Annexure</h3><p>Customer, system and vendor summary.</p><button onClick={()=>generatePdf("annexure")}>↓ Download PDF</button></article>
        <article className="doc"><span className="docNo">W</span><h3>Work Completion Report</h3><p>Equipment details and completion summary.</p><button onClick={()=>generatePdf("wcr")}>↓ Download PDF</button></article>
        <article className="doc"><span className="docNo">M</span><h3>Model Agreement</h3><p>Draft agreement details and signature lines.</p><button onClick={()=>generatePdf("model-agreement")}>↓ Download PDF</button></article>
      </div>
      <div className="bottomActions"><button onClick={saveCustomerRecord}>▣ {currentRecordId ? "Update customer record" : "Save customer record"}</button><button className="secondary" onClick={()=>{setCurrentRecordId(null);setForm(initial);setOcrText("");setAadhaar(null);setAadhaarPreview("");setStatus("New customer form ready.");}}>＋ New customer</button><button className="secondary" onClick={saveFields}>Export form data (JSON)</button><button className="secondary" onClick={()=>{setForm(initial);setCurrentRecordId(null);setOcrText("");setAadhaar(null);setAadhaarPreview("");setStatus("Form cleared.");}}>Clear form</button></div>
    </section>
    {pdfPreview && <div className="pdfModalBackdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closePdfPreview();}}><section className="pdfModal" role="dialog" aria-modal="true" aria-labelledby="pdf-preview-title"><header className="pdfModalHead"><div><span className="eyebrow">DOCUMENT PREVIEW</span><h2 id="pdf-preview-title">{pdfPreview.title}</h2><p>Check the pages and details before downloading.</p></div><button className="secondary" onClick={closePdfPreview} aria-label="Close preview">✕ Close</button></header><iframe className="pdfFrame" src={pdfPreview.url} title={pdfPreview.title + " PDF preview"} /><div className="pdfModalActions">{pdfPreview.title === "Model Agreement" && <button className="secondary" onClick={printModelAgreementInCorrectOrder}>🖨 Print Model Agreement (correct order)</button>}<a className="downloadLink" href={pdfPreview.url} download={pdfPreview.filename}>↓ Download PDF</a><button className="secondary" onClick={closePdfPreview}>Back to form</button></div></section></div>}
    <footer><div className="footerBrand"><strong>TEJASWINI SALES</strong><span>Solar Document Studio</span></div><span className="footerCredit">Designed &amp; engineered by <strong>NEXSA TECHNOLOGIES</strong><br/>Verify all customer and equipment details before official submission.</span></footer>
  </main>;
}
