import { useState, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { motion, AnimatePresence } from 'framer-motion';
import QRCode from 'react-qr-code';
import { 
  HiCloudUpload, 
  HiDocumentText, 
  HiX, 
  HiCheckCircle,
  HiExclamationCircle,
  HiCube,
  HiQrcode,
  HiDownload,
  HiPencil,
  HiEye,
  HiEyeOff,
  HiShieldCheck,
  HiSave,
  HiRefresh
} from 'react-icons/hi';
import toast from 'react-hot-toast';
import api from '../../../services/api';

// Field label mapping for better display
const FIELD_LABELS = {
  holderName: 'Holder Name',
  recipientName: 'Recipient Name',
  name: 'Name',
  documentNumber: 'Document Number',
  certificateNumber: 'Certificate Number',
  issueDate: 'Issue Date',
  expiryDate: 'Expiry Date',
  issuingAuthority: 'Issuing Authority',
  institution: 'Institution',
  qualification: 'Qualification',
  grade: 'Grade',
  course: 'Course',
  department: 'Department',
  validFrom: 'Valid From',
  validUntil: 'Valid Until',
  studentId: 'Student ID',
  dateOfBirth: 'Date of Birth',
  address: 'Address',
  phone: 'Phone',
  email: 'Email',
  documentType: 'Document Type',
};

const UploadCertificate = () => {
  const [files, setFiles] = useState([]);
  const [processingState, setProcessingState] = useState(null); // null, 'uploading', 'review', 'saving', 'complete'
  const [uploadResult, setUploadResult] = useState(null);
  const [extractedFields, setExtractedFields] = useState({});
  const [fieldVisibility, setFieldVisibility] = useState({});
  const [editingField, setEditingField] = useState(null);
  const [documentTitle, setDocumentTitle] = useState('');

  const onDrop = useCallback((acceptedFiles) => {
    const newFiles = acceptedFiles.map(file => ({
      file,
      id: Math.random().toString(36).substr(2, 9),
      preview: URL.createObjectURL(file),
    }));
    setFiles(newFiles);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'image/*': ['.jpeg', '.jpg', '.png'],
      'application/pdf': ['.pdf'],
    },
    maxFiles: 1,
    maxSize: 10 * 1024 * 1024,
  });

  const removeFile = (id) => {
    setFiles(prev => prev.filter(f => f.id !== id));
  };

  const handleUpload = async () => {
    if (files.length === 0) {
      toast.error('Please select a document to upload');
      return;
    }

    setProcessingState('uploading');

    try {
      const title = files[0].file.name.replace(/\.[^/.]+$/, '');
      const result = await api.upload(files[0].file, title);

      if (result.success) {
        setUploadResult(result.data);
        setDocumentTitle(result.data.title || title);
        
        // Fetch full certificate details to get extracted fields
        const certDetails = await api.getCertificate(result.data.certificateId);
        
        if (certDetails.success && certDetails.data) {
          // Initialize extracted fields from primaryDetails and verificationSummary
          const fields = {
            ...(certDetails.data.primaryDetails?.fields || {}),
            ...(certDetails.data.verificationSummary || {}),
          };
          
          // Remove internal fields
          delete fields.integrityHash;
          delete fields.confidenceScore;
          
          setExtractedFields(fields);
          
          // Initialize visibility - all fields visible by default
          const visibility = {};
          Object.keys(fields).forEach(key => {
            visibility[key] = 'public'; // 'public', 'protected', 'private'
          });
          setFieldVisibility(visibility);
        }
        
        setProcessingState('review');
        toast.success('Document uploaded! Please review the extracted fields.');
      } else {
        throw new Error(result.message);
      }
    } catch (error) {
      toast.error(error.message || 'Upload failed');
      setProcessingState(null);
    }
  };

  const handleFieldChange = (key, value) => {
    setExtractedFields(prev => ({
      ...prev,
      [key]: value
    }));
  };

  const toggleFieldVisibility = (key) => {
    setFieldVisibility(prev => {
      const current = prev[key];
      const next = current === 'public' ? 'protected' : current === 'protected' ? 'private' : 'public';
      return { ...prev, [key]: next };
    });
  };

  const handleSaveChanges = async () => {
    setProcessingState('saving');
    
    try {
      // Update the certificate fields
      const updateResult = await api.updateCertificateFields(uploadResult.certificateId, {
        title: documentTitle,
        fields: extractedFields,
        verificationSummary: {
          holderName: extractedFields.holderName || extractedFields.name || extractedFields.recipientName,
          documentNumber: extractedFields.documentNumber || extractedFields.certificateNumber,
          issueDate: extractedFields.issueDate,
          issuingAuthority: extractedFields.issuingAuthority || extractedFields.institution,
          qualification: extractedFields.qualification,
          grade: extractedFields.grade,
          validUntil: extractedFields.expiryDate || extractedFields.validUntil,
        }
      });

      if (!updateResult.success) {
        throw new Error(updateResult.message || 'Failed to update fields');
      }

      // Update field visibility
      const publicFields = [];
      const protectedFields = [];
      const privateFields = [];
      
      Object.entries(fieldVisibility).forEach(([key, visibility]) => {
        if (visibility === 'public') publicFields.push(key);
        else if (visibility === 'protected') protectedFields.push(key);
        else privateFields.push(key);
      });

      await api.updateFieldVisibility(uploadResult.certificateId, {
        publicFields,
        protectedFields,
        privateFields
      });

      setProcessingState('complete');
      toast.success('Document saved successfully!');
    } catch (error) {
      toast.error(error.message || 'Failed to save changes');
      setProcessingState('review');
    }
  };

  const downloadQR = () => {
    const svg = document.getElementById('qr-code');
    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const link = document.createElement('a');
      link.download = `${uploadResult.certificateId}-qr.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    };
    img.src = 'data:image/svg+xml;base64,' + btoa(svgData);
  };

  const resetUpload = () => {
    setFiles([]);
    setProcessingState(null);
    setUploadResult(null);
    setExtractedFields({});
    setFieldVisibility({});
    setEditingField(null);
    setDocumentTitle('');
  };

  const getVisibilityIcon = (visibility) => {
    switch (visibility) {
      case 'public': return <HiEye className="w-4 h-4 text-green-400" />;
      case 'protected': return <HiShieldCheck className="w-4 h-4 text-yellow-400" />;
      case 'private': return <HiEyeOff className="w-4 h-4 text-red-400" />;
      default: return <HiEye className="w-4 h-4" />;
    }
  };

  const getVisibilityLabel = (visibility) => {
    switch (visibility) {
      case 'public': return 'Public - Visible to everyone';
      case 'protected': return 'Protected - Requires access key';
      case 'private': return 'Private - Only you can see';
      default: return 'Public';
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white mb-2">Upload Document</h1>
        <p className="text-gray-400">Upload a document to generate a verifiable record with unique ID and QR code</p>
      </div>

      <AnimatePresence mode="wait">
        {!processingState ? (
          <motion.div
            key="upload"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
          >
            {/* Dropzone */}
            <div
              {...getRootProps()}
              className={`border-2 border-dashed rounded-2xl p-12 text-center cursor-pointer transition-all
                ${isDragActive 
                  ? 'border-primary-500 bg-primary-500/10' 
                  : 'border-white/20 hover:border-primary-500/50 bg-dark-100/30'
                }`}
            >
              <input {...getInputProps()} />
              <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-primary-600/20 to-accent-600/20 
                flex items-center justify-center">
                <HiCloudUpload className="w-8 h-8 text-primary-400" />
              </div>
              {isDragActive ? (
                <p className="text-white text-lg">Drop your document here...</p>
              ) : (
                <>
                  <p className="text-white text-lg mb-2">Drag & drop your document here</p>
                  <p className="text-gray-400 text-sm mb-4">or click to browse files</p>
                  <p className="text-gray-500 text-xs">Supports: PDF, JPEG, PNG (max 10MB)</p>
                </>
              )}
            </div>

            {/* File List */}
            {files.length > 0 && (
              <div className="mt-6 space-y-3">
                {files.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-4 p-4 bg-dark-100/50 rounded-xl border border-white/10"
                  >
                    <div className="w-12 h-12 rounded-lg bg-white/5 flex items-center justify-center">
                      <HiDocumentText className="w-6 h-6 text-primary-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-medium truncate">{item.file.name}</p>
                      <p className="text-gray-400 text-sm">{(item.file.size / 1024 / 1024).toFixed(2)} MB</p>
                    </div>
                    <button onClick={() => removeFile(item.id)} className="p-2 text-gray-400 hover:text-red-400">
                      <HiX className="w-5 h-5" />
                    </button>
                  </div>
                ))}

                <button onClick={handleUpload} className="w-full btn-primary mt-6">
                  Upload & Extract Fields
                </button>
              </div>
            )}
          </motion.div>
        ) : processingState === 'uploading' ? (
          <motion.div
            key="processing"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-12 text-center"
          >
            <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-primary-600/20 flex items-center justify-center">
              <div className="w-10 h-10 border-4 border-primary-600/30 border-t-primary-600 rounded-full animate-spin"></div>
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Processing Document...</h2>
            <p className="text-gray-400">Extracting fields using AI analysis</p>
          </motion.div>
        ) : processingState === 'review' ? (
          <motion.div
            key="review"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="space-y-6"
          >
            {/* Document Info */}
            <div className="bg-dark-100/50 rounded-2xl border border-white/10 p-6">
              <div className="flex items-center gap-3 mb-4">
                <HiDocumentText className="w-6 h-6 text-primary-400" />
                <h3 className="text-lg font-semibold text-white">Document Information</h3>
              </div>
              
              <div className="mb-4">
                <label className="block text-gray-400 text-sm mb-2">Document Title</label>
                <input
                  type="text"
                  value={documentTitle}
                  onChange={(e) => setDocumentTitle(e.target.value)}
                  className="w-full bg-dark-200 border border-white/10 rounded-lg px-4 py-3 text-white
                    focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500/50"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-gray-400">Document ID:</span>
                  <span className="text-white ml-2 font-mono">{uploadResult?.certificateId}</span>
                </div>
                <div>
                  <span className="text-gray-400">Extraction Status:</span>
                  <span className={`ml-2 ${uploadResult?.extraction?.status === 'completed' ? 'text-green-400' : 'text-yellow-400'}`}>
                    {uploadResult?.extraction?.status || 'N/A'}
                  </span>
                </div>
                {uploadResult?.extraction?.confidenceScore > 0 && (
                  <div className="col-span-2">
                    <span className="text-gray-400">AI Confidence:</span>
                    <span className="text-white ml-2">{uploadResult?.extraction?.confidenceScore}%</span>
                  </div>
                )}
              </div>
            </div>

            {/* Extracted Fields */}
            <div className="bg-dark-100/50 rounded-2xl border border-white/10 p-6">
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <HiPencil className="w-6 h-6 text-accent-400" />
                  <h3 className="text-lg font-semibold text-white">Extracted Fields</h3>
                </div>
                <p className="text-gray-400 text-sm">Click to edit • Click icon to change visibility</p>
              </div>

              {Object.keys(extractedFields).length === 0 ? (
                <p className="text-gray-400 text-center py-8">No fields were extracted from this document.</p>
              ) : (
                <div className="space-y-3">
                  {Object.entries(extractedFields).map(([key, value]) => (
                    <div 
                      key={key} 
                      className="flex items-center gap-4 p-4 bg-white/5 rounded-xl border border-white/10 hover:border-white/20 transition-all"
                    >
                      {/* Visibility Toggle */}
                      <button
                        onClick={() => toggleFieldVisibility(key)}
                        className="p-2 rounded-lg bg-dark-200 hover:bg-dark-300 transition-colors"
                        title={getVisibilityLabel(fieldVisibility[key])}
                      >
                        {getVisibilityIcon(fieldVisibility[key])}
                      </button>
                      
                      {/* Field Label */}
                      <div className="w-40 flex-shrink-0">
                        <span className="text-gray-400 text-sm">{FIELD_LABELS[key] || key}</span>
                      </div>
                      
                      {/* Field Value */}
                      <div className="flex-1">
                        {editingField === key ? (
                          <input
                            type="text"
                            value={value || ''}
                            onChange={(e) => handleFieldChange(key, e.target.value)}
                            onBlur={() => setEditingField(null)}
                            onKeyDown={(e) => e.key === 'Enter' && setEditingField(null)}
                            autoFocus
                            className="w-full bg-dark-200 border border-primary-500 rounded-lg px-3 py-2 text-white
                              focus:outline-none focus:ring-1 focus:ring-primary-500/50"
                          />
                        ) : (
                          <button
                            onClick={() => setEditingField(key)}
                            className="w-full text-left px-3 py-2 text-white hover:bg-white/5 rounded-lg transition-colors"
                          >
                            {value || <span className="text-gray-500 italic">Click to add value</span>}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Visibility Legend */}
              <div className="mt-6 pt-4 border-t border-white/10">
                <p className="text-gray-400 text-sm mb-3">Field Visibility Levels:</p>
                <div className="flex flex-wrap gap-4 text-sm">
                  <div className="flex items-center gap-2">
                    <HiEye className="w-4 h-4 text-green-400" />
                    <span className="text-gray-300">Public - Anyone can see</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <HiShieldCheck className="w-4 h-4 text-yellow-400" />
                    <span className="text-gray-300">Protected - Requires access key</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <HiEyeOff className="w-4 h-4 text-red-400" />
                    <span className="text-gray-300">Private - Only owner can see</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-4">
              <button
                onClick={resetUpload}
                className="flex-1 btn-secondary flex items-center justify-center gap-2"
              >
                <HiRefresh className="w-5 h-5" />
                Start Over
              </button>
              <button
                onClick={handleSaveChanges}
                className="flex-1 btn-primary flex items-center justify-center gap-2"
              >
                <HiSave className="w-5 h-5" />
                Save & Continue
              </button>
            </div>
          </motion.div>
        ) : processingState === 'saving' ? (
          <motion.div
            key="saving"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-12 text-center"
          >
            <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-primary-600/20 flex items-center justify-center">
              <div className="w-10 h-10 border-4 border-primary-600/30 border-t-primary-600 rounded-full animate-spin"></div>
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Saving Changes...</h2>
            <p className="text-gray-400">Updating document fields and visibility settings</p>
          </motion.div>
        ) : (
          <motion.div
            key="complete"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-8"
          >
            <div className="text-center mb-8">
              <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-accent-600/20 flex items-center justify-center">
                <HiCheckCircle className="w-12 h-12 text-accent-500" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-2">Document Saved!</h2>
              <p className="text-gray-400">Your document has been processed and saved with your settings</p>
            </div>

            {/* Results Grid */}
            <div className="grid md:grid-cols-2 gap-6 mb-8">
              {/* Certificate Info */}
              <div className="bg-white/5 rounded-xl p-6 border border-white/10">
                <div className="flex items-center gap-3 mb-4">
                  <HiCube className="w-6 h-6 text-primary-400" />
                  <h3 className="text-white font-semibold">Certificate Details</h3>
                </div>
                <div className="space-y-3">
                  <div>
                    <div className="text-gray-400 text-xs mb-1">Certificate ID</div>
                    <div className="text-white font-mono">{uploadResult?.certificateId}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 text-xs mb-1">Document Name</div>
                    <div className="text-white">{documentTitle}</div>
                  </div>
                  <div>
                    <div className="text-gray-400 text-xs mb-1">Document Hash (SHA-256)</div>
                    <div className="text-white text-xs font-mono break-all">{uploadResult?.documentHash}</div>
                  </div>
                </div>
              </div>

              {/* QR Code */}
              <div className="bg-white/5 rounded-xl p-6 border border-white/10">
                <div className="flex items-center gap-3 mb-4">
                  <HiQrcode className="w-6 h-6 text-primary-400" />
                  <h3 className="text-white font-semibold">Verification QR Code</h3>
                </div>
                <div className="flex items-center gap-4">
                  <div className="bg-white p-2 rounded-lg">
                    <QRCode
                      id="qr-code"
                      value={JSON.stringify({ 
                        certificateId: uploadResult?.certificateId, 
                        accessKey: uploadResult?.accessKey 
                      })}
                      size={100}
                    />
                  </div>
                  <div className="flex-1">
                    <p className="text-gray-400 text-sm mb-2">Scan to verify this certificate</p>
                    <button onClick={downloadQR} className="flex items-center gap-2 text-primary-400 hover:text-primary-300 text-sm">
                      <HiDownload className="w-4 h-4" />
                      Download QR
                    </button>
                  </div>
                </div>
              </div>

              {/* Access Key */}
              <div className="md:col-span-2 bg-yellow-500/10 rounded-xl p-6 border border-yellow-500/30">
                <div className="flex items-center gap-3 mb-4">
                  <HiExclamationCircle className="w-6 h-6 text-yellow-400" />
                  <h3 className="text-white font-semibold">Private Access Key</h3>
                </div>
                <div className="bg-dark-200/50 rounded-lg p-4 mb-3">
                  <code className="text-yellow-400 font-mono text-lg">{uploadResult?.accessKey}</code>
                </div>
                <p className="text-gray-400 text-sm">
                  ⚠️ Save this key securely! It's required for full certificate verification and protected fields.
                </p>
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-4 justify-center">
              <button onClick={resetUpload} className="btn-secondary">
                Upload Another
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default UploadCertificate;
