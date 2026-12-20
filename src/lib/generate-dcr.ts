import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import type { FormData } from "./types"
import { formatDate } from "./utils"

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
      // Fit within both box dimensions and center the signature to prevent overflow.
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



export const generateDCR = async (data: FormData, download = false) => {
  const doc = new jsPDF({ compress: true })

  // Set document properties
  doc.setProperties({
    title: "Annexure-I Commissioning Report",
    subject: "Renewable Energy Generating System",
    author: data.companyName,
    creator: data.installerName,
  })

  // Add header
  doc.setFontSize(16)
  doc.setFont("helvetica", "bold")
  doc.text("Renewable Energy Generating System", doc.internal.pageSize.width / 2, 15, { align: "center" })

  doc.setFontSize(14)
  doc.text("Annexure-I", doc.internal.pageSize.width / 2, 22, { align: "center" })
  doc.text("(Commissioning Report for RE System)", doc.internal.pageSize.width / 2, 29, { align: "center" })

  // Add table with consumer details
  autoTable(doc, {
    startY: 35,
    head: [["SNo.", "Particulars", "As Commissioned"]],
    body: [
      ["1", "Name of the Consumer", data.consumerName],
      ["2", "Consumer Number", data.consumerNumber],
      ["3", "Mobile Number", data.mobileNumber],
      ["4", "E-mail", data.email],
      ["5", "Address of Installation", data.address],
      ["6", "RE Arrangement Type", data.reArrangementType],
      ["7", "RE Source", data.reSource],
      ["8", "Sanctioned Capacity(KW)", data.sanctionedCapacity],
      ["9", "Capacity Type", data.capacityType],
      ["10", "Project Model", data.projectModel],
      ["11", "RE installed Capacity(Rooftop)(KW)", data.installedCapacityRooftop],
      ["12", "RE installed Capacity(Rooftop + Ground)(KW)", data.installedCapacityTotal],
      ["13", "RE installed Capacity(Ground)(KW)", data.installedCapacityGround],
      ["14", "Installation date", formatDate(data.installationDate)],
      ["15", "SolarPV Details Inverter Capacity(KW)", data.inverterCapacity],
      ["", "Inverter Make", data.inverterMake],
      ["", "No .of PV Modules", data.numberOfModules],
      ["", "Module Capacity (KW)", data.moduleCapacity],
    ],
    theme: "grid",
    headStyles: { fillColor: [220, 220, 220], textColor: [0, 0, 0], fontStyle: "bold" },
    styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: {
      0: { cellWidth: 15 },
      1: { cellWidth: 80 },
      2: { cellWidth: 80 },
    },
  })

  // After the table ends, add a new page
  doc.addPage()
  
  // Add the title in center alignment
  doc.setFontSize(16)
  doc.setFont("helvetica", "bold")
  doc.text("Proforma-A", doc.internal.pageSize.width / 2, 20, { align: "center" })
  
  doc.setFontSize(14)
  doc.text("COMMISSIONING REPORT (PROVISIONAL) FOR GRID CONNECTED SOLAR", doc.internal.pageSize.width / 2, 30, { align: "center" })
  doc.text("PHOTOVOLTAIC POWER PLANT (with Net-metering facility)", doc.internal.pageSize.width / 2, 40, { align: "center" })

  // Add certification text
  doc.setFontSize(10)
  doc.setFont("helvetica", "normal")
  const certificationText = `Certified that a Grid Connected SPV Power Plant of ${data.sanctionedCapacity} KWp capacity has been installed at the site ${data.address} District ${data.address.split(" ").pop()} of MAHARASHTRA which has been installed by M/S ${data.companyName} on ${formatDate(data.installationDate)}.\nThe system is as per BIS/MNRE specifications. The system has been checked for its performance and found in order for further commissioning.`

  const textLines = doc.splitTextToSize(certificationText, 180)
  doc.text(textLines, 14, 60)

  // Add signature fields
  const signatureY = 100
  doc.setFontSize(10)

  // Add signature boxes with increased size
  const boxWidth = 60
  const boxHeight = 30
  doc.rect(20, signatureY - 15, boxWidth, boxHeight) // Box for beneficiary signature
  doc.rect(120, signatureY - 15, boxWidth, boxHeight) // Box for agency signature

  // Add signature labels
  doc.text("Signature of the beneficiary", 30, signatureY + 20)
  doc.text("Signature of the agency with name, seal and date", 110, signatureY + 20)

  const imagePromises = [];

  // Usage for customer signature (Fixed 50x30)
  if (data.customerSignature) {
    imagePromises.push(addImageWithFixedSize(doc, data.customerSignature, 25, signatureY - 13, 50, 30));
  }

  // Usage for company stamp (Fixed 50x30)
  if (data.companyStamp) {
    imagePromises.push(addImageWithFixedSize(doc, data.companyStamp, 125, signatureY - 13, 50, 30));
  }
  await Promise.all(imagePromises);

  // Add MSEDCL inspection text
  const inspectionY = signatureY + 50
  doc.setFontSize(10)
  doc.text(
    "The above RTS installation has been inspected by me for Pre-Commissioning Testing of Roof Top Solar",
    14,
    inspectionY,
  )
  doc.text(
    `Connection on DT ${formatDate(data.msedclInspectionDate)} as per guidelines issued by the office of The Chief Engineer vide letter no 21653 on`,
    14,
    inspectionY + 5,
  )
  doc.text("dt.18.08.2022 and found in order for commissioning.", 14, inspectionY + 10)

  // Add MSEDCL officer signature
  const officerY = inspectionY + 25
  doc.text("Signature of the MSEDCL Officer", 14, officerY + 20)
  doc.text(`Name: ${data.msedclOfficerName}`, 14, officerY + 25)
  doc.text(`Designation: ${data.msedclOfficerDesignation}`, 14, officerY + 30)
  doc.text("Date and seal", 14, officerY + 35)

  // Instead of saving directly, return blob for preview or save for download
  if (download) {
    doc.save("Annexure-DCR.pdf")
  } else {
    return doc.output('blob')
  }
}

