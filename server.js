const express = require('express');
const multer  = require('multer');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3000;

// Store uploads in system temp dir
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB max
});

// Allowed conversions map: inputExt -> [outputFormats]
const ALLOWED = {
  docx: ['pdf', 'html', 'txt'],
  pptx: ['pdf'],
  xlsx: ['pdf', 'csv'],
  html: ['pdf'],
};

// LibreOffice format name map
const LO_FORMAT = {
  pdf:  'pdf',
  html: 'html',
  txt:  'text',
  csv:  'csv',
};

function convertWithLibreOffice(inputPath, outputFormat, outputDir) {
  return new Promise((resolve, reject) => {
    const fmt = LO_FORMAT[outputFormat];
    const cmd = `soffice --headless --convert-to ${fmt} --outdir "${outputDir}" "${inputPath}"`;
    exec(cmd, { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`LibreOffice error: ${stderr || err.message}`));
      // LibreOffice names output as <basename>.<ext>
      const basename = path.basename(inputPath, path.extname(inputPath));
      const ext = outputFormat === 'txt' ? 'txt' : outputFormat;
      const outFile = path.join(outputDir, `${basename}.${ext}`);
      if (!fs.existsSync(outFile)) {
        // Try alternate names LO sometimes produces
        const files = fs.readdirSync(outputDir).filter(f => f.startsWith(basename));
        if (files.length === 0) return reject(new Error('Output file not found after conversion'));
        return resolve(path.join(outputDir, files[0]));
      }
      resolve(outFile);
    });
  });
}

// POST /convert
app.post('/convert', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const { originalname, path: tmpPath } = req.file;
  const inputExt = path.extname(originalname).replace('.', '').toLowerCase();
  const outputFormat = (req.body.outputFormat || '').toLowerCase();

  // Validate
  if (!ALLOWED[inputExt]) {
    fs.unlinkSync(tmpPath);
    return res.status(400).json({ error: `Unsupported input format: ${inputExt}` });
  }
  if (!ALLOWED[inputExt].includes(outputFormat)) {
    fs.unlinkSync(tmpPath);
    return res.status(400).json({
      error: `Cannot convert ${inputExt} to ${outputFormat}. Allowed: ${ALLOWED[inputExt].join(', ')}`,
    });
  }

  // Rename temp file to have correct extension (LibreOffice needs it)
  const namedInput = path.join(os.tmpdir(), `${path.basename(tmpPath)}.${inputExt}`);
  fs.renameSync(tmpPath, namedInput);

  try {
    const outDir = os.tmpdir();
    const outputPath = await convertWithLibreOffice(namedInput, outputFormat, outDir);

    const outBasename = path.basename(originalname, path.extname(originalname));
    const downloadName = `${outBasename}.${outputFormat}`;

    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('Content-Type', getMimeType(outputFormat));

    const stream = fs.createReadStream(outputPath);
    stream.pipe(res);
    stream.on('end', () => {
      // Cleanup
      try { fs.unlinkSync(namedInput); } catch {}
      try { fs.unlinkSync(outputPath); } catch {}
    });
  } catch (err) {
    try { fs.unlinkSync(namedInput); } catch {}
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /formats — tells app what conversions are supported
app.get('/formats', (req, res) => res.json(ALLOWED));

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok' }));

function getMimeType(fmt) {
  return {
    pdf:  'application/pdf',
    html: 'text/html',
    txt:  'text/plain',
    csv:  'text/csv',
  }[fmt] || 'application/octet-stream';
}

app.listen(PORT, () => console.log(`FileConverter API running on port ${PORT}`));
