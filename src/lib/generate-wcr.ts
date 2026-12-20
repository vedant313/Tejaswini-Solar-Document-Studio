import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { FormData } from "./types";

const compressImageForPdf = (imgData: string, maxDimension = 1200, quality = 0.55) =>
  new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return resolve(imgData);
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(imgData);
    img.src = imgData;
  });

const removeSignatureBackground = (imgData: string, maxDimension = 700) =>
  new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return resolve(imgData);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const data = pixels.data;
      for (let i = 0; i < data.length; i += 4) {
        const darkness = 255 - Math.min(data[i], data[i + 1], data[i + 2]);
        const inkAlpha = Math.max(0, Math.min(255, Math.round((darkness - 12) * 1.25)));
        data[i + 3] = Math.min(data[i + 3], inkAlpha);
      }
      context.putImageData(pixels, 0, 0);

      // Crop transparent margins around the actual ink so the signature fills its allotted box.
      let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const alpha = data[(y * canvas.width + x) * 4 + 3];
          if (alpha > 24) {
            minX = Math.min(minX, x); minY = Math.min(minY, y);
            maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
          }
        }
      }
      if (maxX < minX || maxY < minY) return resolve(canvas.toDataURL("image/png"));
      const padX = Math.max(3, Math.round((maxX - minX + 1) * 0.04));
      const padY = Math.max(3, Math.round((maxY - minY + 1) * 0.08));
      minX = Math.max(0, minX - padX); minY = Math.max(0, minY - padY);
      maxX = Math.min(canvas.width - 1, maxX + padX); maxY = Math.min(canvas.height - 1, maxY + padY);
      const cropped = document.createElement("canvas");
      cropped.width = maxX - minX + 1;
      cropped.height = maxY - minY + 1;
      const croppedContext = cropped.getContext("2d");
      if (!croppedContext) return resolve(canvas.toDataURL("image/png"));
      croppedContext.drawImage(canvas, minX, minY, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
      resolve(cropped.toDataURL("image/png"));
    };
    img.onerror = () => resolve(imgData);
    img.src = imgData;
  });

const addImageWithFixedSize = async (
  doc: jsPDF,
  imgData: string,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number
) => {
  const compressed = await removeSignatureBackground(imgData, 700);
  return new Promise<void>((resolve) => {
    const img = new Image();
    img.src = compressed;
    img.onload = () => {
      // Fit inside BOTH bounds so wide/short signatures never overflow the signature box.
      const scale = Math.min(maxWidth / img.width, maxHeight / img.height);
      const imgWidth = img.width * scale;
      const imgHeight = img.height * scale;
      const centeredX = x + (maxWidth - imgWidth) / 2;
      const centeredY = y + (maxHeight - imgHeight) / 2;
      doc.addImage(compressed, "PNG", centeredX, centeredY, imgWidth, imgHeight, undefined, "FAST");
      resolve();
    };
    img.onerror = () => resolve();
  });
};



  
export const generateWCR = async (data: FormData, download = false) => {
  const doc = new jsPDF({ compress: true });

  // Set document properties
  doc.setProperties({
    title: "Work Completion Report",
    subject: "Solar Power Plant",
    author: data.companyName,
    creator: data.installerName,
  });

  // Add header
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text(
    "Work Completion Report for Solar Power Plant",
    doc.internal.pageSize.width / 2,
    15,
    { align: "center" }
  );

  // Add table with details
  autoTable(doc, {
    startY: 25,
    head: [["Sr.No", "Component", "Observation"]],
    body: [
      ["1", "Name", data.consumerName],
      ["2", "Consumer number", data.consumerNumber],
      ["3", "Site/Location With Complete Address", data.address],
      ["4", "Category: Govt/Private Sector", data.category],
      ["5", "Total Capacity (KWP)", data.sanctionedCapacity],
      [
        "6",
        "Sanctioned Capacity of solar PV system (KW)",
        data.sanctionedCapacity,
      ],
      [
        "",
        "Installed Capacity of solar PV system (KW)",
        data.installedCapacityRooftop,
      ],
      ["7", "Make of Module", data.moduleManufacturer],
      ["", "Wattage per module", data.moduleWattage],
      ["", "No. of Module", data.numberOfModules],
      ["", "ALMM Model Number", ""],
      ["8", "Make & Model Number of Inverter", data.inverterMake],
      ["", "Rating", data.inverterRating],
      ["", "Type of charge controller/ MPPT", data.chargeControllerType],
      ["", "Capacity of Inverter", data.inverterCapacity],
      ["", "HPD", "N.A."],
      ["", "Year of manufacturing", data.manufacturingYear],
      [
        "9",
        "No. of Separate Earthings with Earth Resistance",
        "3",
      ],
      [
        "",
        "It is certified that the Earth Resistance measure in presence of Licensed Electrical Contractor/Supervisor and found in order i.e. < 5 Ohms as per MNRE OM Dtd. 07.06.24 for CFA Component.",
        "Yes",
      ],
      ["10", "Lightening Arrester", data.lightningArrester],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [220, 220, 220],
      textColor: [0, 0, 0],
      fontStyle: "bold",
    },
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: {
      0: { cellWidth: 15 },
      1: { cellWidth: 80 },
      2: { cellWidth: 80 },
    },
  });

  // Add certification text
  const lastY = (doc as any).lastAutoTable.finalY + 10;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");

  const certificationText = `This is to Certified above Installed Solar PV System is working properly with electrical safety & Islanding switch in case of any presence of backup inverter an arrangement should be made in such way the backup inverter supply should never be synchronized with solar inverter to avoid any electrical accident due to back feeding. We will be held responsible for non-working of islanding mechanism and back feed to the de-energized grid.`;

  const textLines = doc.splitTextToSize(certificationText, 180);
  doc.text(textLines, 14, lastY);

  // Add a new page for the structural stability certification
doc.addPage(); 
doc.setFontSize(14);
doc.setFont("helvetica", "bold");

// Ensure text is placed at a proper position
const stabilityY = 0; // Start high enough on the page
doc.text("", doc.internal.pageSize.width / 2, stabilityY, { align: "center" });

doc.setFontSize(10);
doc.setFont("helvetica", "normal");

const stabilityText = `We, ${data.companyName} & ${data.consumerName}, bearing Consumer Number ${data.consumerNumber}, have obtained requisite permissions from the concerned authority. If in the future, by virtue of any means due to collapsing or damage to the installed solar power plant, MSEDCL will not be held responsible for any loss to property or human life, if any.`;

const stabilityLines = doc.splitTextToSize(stabilityText, 180);
doc.text(stabilityLines, 14, stabilityY + 20); // Ensure text appears on the second page

// Add signature fields
const signatureY = stabilityY + 60;
doc.rect(30, signatureY - 15, 50, 20); // Box for customer signature
doc.rect(130, signatureY - 15, 50, 20); // Box for vendor signature

doc.text("Signature", 45, signatureY + 10);
doc.text(`${data.companyName}`, 30, signatureY + 15);
doc.text("Signature", 145, signatureY + 10);

const imagePromises = [];

// Customer signature in the left box; vendor signature in the right box.
if (data.customerSignature) {
  imagePromises.push(addImageWithFixedSize(doc, data.customerSignature, 35, signatureY - 13, 40, 16));
}
if (data.companyStamp || data.vendorSignature) {
  imagePromises.push(addImageWithFixedSize(doc, data.vendorSignature || data.companyStamp, 135, signatureY - 13, 40, 16));
}

// Instead of adding a third page, continue on the second page
const nextY = 100; // Position after the last table

doc.setFontSize(14);
doc.setFont("helvetica", "bold");
doc.text(
  "Guarantee Certificate Undertaking to be submitted by VENDOR",
  doc.internal.pageSize.width / 2,
  nextY,
  { align: "center" }
);

doc.setFontSize(10);
doc.setFont("helvetica", "normal");
const guaranteeText = `The undersigned will provide the services to the consumers for repairs/maintenance of the RTS plant free of cost for 5 years of the comprehensive Maintenance Contract (CMC) period from the date of commissioning of the plant. Non-performing/under-performing system component will be replaced/repaired free of cost in the CMC period.`;

const guaranteeLines = doc.splitTextToSize(guaranteeText, 180);
doc.text(guaranteeLines, 14, nextY + 15);

// Vendor signature placement
const guaranteeSignY = nextY + 50;
if (data.vendorSignature) {
    imagePromises.push(addImageWithFixedSize(doc, data.vendorSignature, doc.internal.pageSize.width - 88, guaranteeSignY - 18, 58, 22));
  }
  
  // Wait for all images to load before finalizing PDF
  await Promise.all(imagePromises)
doc.text("Vendor Signature ", doc.internal.pageSize.width - 75, guaranteeSignY + 10);

doc.text(`Consumer Number: ${data.consumerNumber}`, 14, guaranteeSignY + 20);
doc.text(`Aadhar Number:     ${data.aadharNumber}`, 14, guaranteeSignY + 25);

// Place Aadhaar image in the existing Aadhaar area on the final WCR page.
if (data.aadharImage) {
  const aadharY = guaranteeSignY + 40;
  const pageWidth = doc.internal.pageSize.width;
  const pageHeight = doc.internal.pageSize.height;
  const left = 14;
  const maxWidth = pageWidth - 28;
  const maxHeight = Math.max(24, Math.min(72, pageHeight - aadharY - 8));
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Aadhar Card:", left, aadharY - 5);
  const compressedAadhar = await compressImageForPdf(data.aadharImage, 1200, 0.5);
  const img = new Image();
  img.src = compressedAadhar;
  await new Promise((resolve) => {
    img.onload = () => {
      const ratio = Math.min(maxWidth / img.width, maxHeight / img.height);
      const width = img.width * ratio;
      const height = img.height * ratio;
      doc.addImage(compressedAadhar, "JPEG", left, aadharY, width, height, undefined, "FAST");
      resolve(true);
    };
    img.onerror = () => resolve(false);
  });
}

  // Instead of saving directly, return blob for preview or save for download
  if (download) {
    doc.save("WCR.pdf");
  } else {
    return doc.output("blob");
  }
};
