import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  HiArrowLeft,
  HiDocumentText,
  HiCheckCircle,
  HiQrcode,
  HiKey,
  HiDownload,
  HiClipboard,
  HiRefresh,
  HiShare,
  HiEye,
  HiEyeOff,
  HiCog,
  HiShieldCheck,
  HiGlobe,
  HiLockClosed
} from 'react-icons/hi';
import toast from 'react-hot-toast';
import api from '../../../services/api';

const CertificateDetails = () => {
  const { id } = useParams();
  const [showAccessKey, setShowAccessKey] = useState(false);
  const [certificate, setCertificate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showVisibilitySettings, setShowVisibilitySettings] = useState(false);
  const [fieldVisibility, setFieldVisibility] = useState(null);
  const [localVisibility, setLocalVisibility] = useState({});
  const [savingVisibility, setSavingVisibility] = useState(false);

  useEffect(() => {
    fetchCertificate();
  }, [id]);

  useEffect(() => {
    if (certificate?._id) {
      fetchFieldVisibility();
    }
  }, [certificate?._id]);

  // Initialize local visibility state when fieldVisibility loads
  useEffect(() => {
    if (fieldVisibility?.availableFields && fieldVisibility?.fieldVisibility) {
      const visibility = {};
      const { publicFields = [], protectedFields = [], privateFields = [] } = fieldVisibility.fieldVisibility;
      
      fieldVisibility.availableFields.forEach(field => {
        if (publicFields.includes(field)) {
          visibility[field] = 'public';
        } else if (protectedFields.includes(field)) {
          visibility[field] = 'protected';
        } else if (privateFields.includes(field)) {
          visibility[field] = 'private';
        } else {
          visibility[field] = 'public'; // default
        }
      });
      
      setLocalVisibility(visibility);
    }
  }, [fieldVisibility]);

  const fetchCertificate = async () => {
    setLoading(true);
    const result = await api.getCertificate(id);
    if (result.success) {
      setCertificate(result.data);
    } else {
      toast.error('Failed to load certificate');
    }
    setLoading(false);
  };

  const fetchFieldVisibility = async () => {
    const result = await api.getFieldVisibility(certificate._id);
    if (result.success) {
      setFieldVisibility(result.data);
    }
  };

  // Cycle through visibility: public -> protected -> private -> public
  const cycleFieldVisibility = async (field) => {
    const current = localVisibility[field] || 'public';
    const next = current === 'public' ? 'protected' : current === 'protected' ? 'private' : 'public';
    
    // Update local state immediately
    setLocalVisibility(prev => ({ ...prev, [field]: next }));
    
    // Build the new settings
    const publicFields = [];
    const protectedFields = [];
    const privateFields = [];
    
    Object.entries({ ...localVisibility, [field]: next }).forEach(([f, v]) => {
      if (v === 'public') publicFields.push(f);
      else if (v === 'protected') protectedFields.push(f);
      else privateFields.push(f);
    });
    
    // Save to server
    setSavingVisibility(true);
    const result = await api.updateFieldVisibility(certificate._id, {
      publicFields,
      protectedFields,
      privateFields
    });
    
    if (result.success) {
      toast.success(`${field} is now ${next}`);
    } else {
      // Revert on error
      setLocalVisibility(prev => ({ ...prev, [field]: current }));
      toast.error('Failed to update visibility');
    }
    setSavingVisibility(false);
  };

  const getVisibilityIcon = (visibility) => {
    switch (visibility) {
      case 'public':
        return <HiGlobe className="w-4 h-4" />;
      case 'protected':
        return <HiKey className="w-4 h-4" />;
      case 'private':
        return <HiLockClosed className="w-4 h-4" />;
      default:
        return <HiGlobe className="w-4 h-4" />;
    }
  };

  const getVisibilityColor = (visibility) => {
    switch (visibility) {
      case 'public':
        return 'bg-green-600/20 text-green-400 border-green-500/30';
      case 'protected':
        return 'bg-yellow-600/20 text-yellow-400 border-yellow-500/30';
      case 'private':
        return 'bg-red-600/20 text-red-400 border-red-500/30';
      default:
        return 'bg-green-600/20 text-green-400 border-green-500/30';
    }
  };

  const formatFieldLabel = (key) => {
    return key
      .replace(/([A-Z])/g, ' $1')
      .replace(/_/g, ' ')
      .replace(/^\w/, c => c.toUpperCase())
      .trim();
  };

  const copyToClipboard = (text, label) => {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard!`);
  };

  const downloadQRCode = () => {
    if (!certificate?.qrCode) return;
    const link = document.createElement('a');
    link.href = certificate.qrCode;
    link.download = `${certificate.certificateId}-qr.png`;
    link.click();
    toast.success('QR Code downloaded!');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 mx-auto mb-4 border-4 border-primary-600/30 border-t-primary-600 rounded-full animate-spin"></div>
          <p className="text-gray-400">Loading document...</p>
        </div>
      </div>
    );
  }

  if (!certificate) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <HiDocumentText className="w-16 h-16 text-gray-600 mx-auto mb-4" />
          <h3 className="text-white text-lg font-medium mb-2">Document not found</h3>
          <p className="text-gray-400 mb-4">The document you're looking for doesn't exist.</p>
          <Link to="/dashboard/certificates" className="btn-primary">
            Back to Documents
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-4 mb-8">
        <Link 
          to="/dashboard/certificates" 
          className="p-2 rounded-lg bg-white/5 text-gray-400 hover:text-white hover:bg-white/10 transition-all"
        >
          <HiArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-white">Document Details</h1>
          <p className="text-gray-400">View your document information</p>
        </div>
        <button onClick={fetchCertificate} className="btn-secondary">
          <HiRefresh className="w-5 h-5 mr-2 inline" />
          Refresh
        </button>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Main Info */}
        <div className="lg:col-span-2 space-y-6">
          {/* Certificate Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 overflow-hidden"
          >
            <div className="bg-gradient-to-r from-primary-600/20 to-accent-600/20 p-6 border-b border-white/10">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-xl bg-gradient-to-br from-primary-600 to-accent-600 
                    flex items-center justify-center">
                    <HiDocumentText className="w-8 h-8 text-white" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-white">{certificate.title}</h2>
                    <p className="text-gray-400 font-mono text-sm">{certificate.certificateId}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-600/20">
                  <HiCheckCircle className="w-4 h-4 text-accent-500" />
                  <span className="text-accent-400 text-sm font-medium">Stored</span>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6">
              <div className="grid sm:grid-cols-2 gap-6">
                <div>
                  <label className="text-gray-500 text-sm">Certificate ID</label>
                  <p className="text-white font-mono">{certificate.certificateId}</p>
                </div>
                <div>
                  <label className="text-gray-500 text-sm">Created Date</label>
                  <p className="text-white font-medium">
                    {new Date(certificate.createdAt).toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </p>
                </div>
                <div>
                  <label className="text-gray-500 text-sm">File Name</label>
                  <p className="text-white font-medium">{certificate.fileName}</p>
                </div>
                <div>
                  <label className="text-gray-500 text-sm">File Size</label>
                  <p className="text-white font-medium">
                    {(certificate.fileSize / 1024).toFixed(2)} KB
                  </p>
                </div>
              </div>
            </div>
          </motion.div>

          {/* Document Hash */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-6"
          >
            <h3 className="text-white font-semibold mb-4">Document Hash (SHA-256)</h3>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-primary-400 text-sm font-mono bg-dark-200/50 rounded-lg p-4 break-all">
                {certificate.documentHash}
              </code>
              <button
                onClick={() => copyToClipboard(certificate.documentHash, 'Hash')}
                className="p-3 text-gray-400 hover:text-white transition-colors bg-white/5 rounded-lg"
              >
                <HiClipboard className="w-5 h-5" />
              </button>
            </div>
            <p className="text-gray-500 text-sm mt-3">
              This unique hash represents your document's fingerprint. Any modification to the document will result in a different hash.
            </p>
          </motion.div>

          {/* Extracted Fields Display */}
          {(() => {
            // Get fields from primaryDetails.fields and verificationSummary
            const primaryFields = certificate.primaryDetails?.fields || {};
            const summaryFields = certificate.verificationSummary || {};
            
            // Merge both sources, filter out internal/metadata fields
            // Note: typeof null === 'object' in JS, so we need special handling
            const skipFields = ['confidenceScore', 'integrityHash', '$__', '$isNew', '$parent', '$', 'doc', '_doc', '__v', '_id'];
            const allFields = { ...summaryFields, ...primaryFields };
            const fieldEntries = Object.entries(allFields).filter(([key, value]) => 
              !skipFields.includes(key) && 
              !key.startsWith('$') && 
              !key.startsWith('_') &&
              (value === null || typeof value !== 'object')
            );

            return fieldEntries.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.12 }}
                className="bg-dark-100/50 rounded-2xl border border-white/10 p-6"
              >
                <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
                  <HiDocumentText className="w-5 h-5 text-accent-400" />
                  Extracted Document Fields
                </h3>
                <div className="grid sm:grid-cols-2 gap-4">
                  {fieldEntries.map(([key, value]) => (
                    <div key={key} className="bg-white/5 rounded-lg p-4 border border-white/5">
                      <label className="text-gray-500 text-xs uppercase tracking-wide">
                        {formatFieldLabel(key)}
                      </label>
                      <p className={`mt-1 font-medium ${
                        value && value !== 'Not detected' && value !== 'N/A' && value !== 'Not specified'
                          ? 'text-white' 
                          : 'text-gray-500 italic'
                      }`}>
                        {value || 'Not detected'}
                      </p>
                    </div>
                  ))}
                </div>
                {certificate.extractionStatus && (
                  <div className="mt-4 pt-4 border-t border-white/10 flex items-center justify-between">
                    <span className="text-gray-500 text-sm">Extraction Status</span>
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                      certificate.extractionStatus === 'completed' 
                        ? 'bg-green-600/20 text-green-400' 
                        : certificate.extractionStatus === 'failed'
                        ? 'bg-red-600/20 text-red-400'
                        : 'bg-yellow-600/20 text-yellow-400'
                    }`}>
                      {certificate.extractionStatus.charAt(0).toUpperCase() + certificate.extractionStatus.slice(1)}
                    </span>
                  </div>
                )}
              </motion.div>
            );
          })()}

          {/* Field Visibility Control */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 overflow-hidden"
          >
            <button
              onClick={() => setShowVisibilitySettings(!showVisibilitySettings)}
              className="w-full flex items-center justify-between p-6 text-left hover:bg-white/5 transition-all"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-purple-600/20 flex items-center justify-center">
                  <HiShieldCheck className="w-5 h-5 text-purple-400" />
                </div>
                <div>
                  <h3 className="text-white font-semibold">Access Control Settings</h3>
                  <p className="text-gray-400 text-sm">Control what others can see when verifying</p>
                </div>
              </div>
              <HiCog className={`w-5 h-5 text-gray-400 transition-transform ${showVisibilitySettings ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence>
              {showVisibilitySettings && fieldVisibility && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="px-6 pb-6 space-y-4 border-t border-white/10 pt-4">
                    {/* Legend */}
                    <div className="flex flex-wrap gap-4 mb-4 p-3 bg-dark-200/50 rounded-xl">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-md bg-green-600/20 flex items-center justify-center">
                          <HiGlobe className="w-3.5 h-3.5 text-green-400" />
                        </div>
                        <span className="text-green-400 text-xs font-medium">Public - Visible to all</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-md bg-yellow-600/20 flex items-center justify-center">
                          <HiKey className="w-3.5 h-3.5 text-yellow-400" />
                        </div>
                        <span className="text-yellow-400 text-xs font-medium">Protected - Requires key</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-md bg-red-600/20 flex items-center justify-center">
                          <HiLockClosed className="w-3.5 h-3.5 text-red-400" />
                        </div>
                        <span className="text-red-400 text-xs font-medium">Private - Only you</span>
                      </div>
                    </div>

                    {/* Fields List */}
                    <div className="space-y-2">
                      {fieldVisibility.availableFields?.map(field => {
                        const visibility = localVisibility[field] || 'public';
                        return (
                          <div 
                            key={field}
                            className="flex items-center justify-between p-3 bg-dark-200/30 rounded-xl border border-white/5"
                          >
                            <div className="flex-1">
                              <p className="text-white text-sm font-medium">{formatFieldLabel(field)}</p>
                              <p className="text-gray-500 text-xs">
                                {visibility === 'public' && 'Anyone verifying can see this field'}
                                {visibility === 'protected' && 'Only people with the access key can see this'}
                                {visibility === 'private' && 'Only you can see this field'}
                              </p>
                            </div>
                            <button
                              onClick={() => cycleFieldVisibility(field)}
                              disabled={savingVisibility}
                              className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-all
                                hover:scale-105 active:scale-95 disabled:opacity-50 ${getVisibilityColor(visibility)}`}
                              title={`Click to change visibility (current: ${visibility})`}
                            >
                              {getVisibilityIcon(visibility)}
                              <span className="text-xs font-medium capitalize">{visibility}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Helper text */}
                    <div className="pt-4 border-t border-white/10">
                      <p className="text-gray-500 text-xs flex items-center gap-2">
                        <HiRefresh className="w-4 h-4" />
                        Click the visibility button to cycle through: Public → Protected → Private → Public
                      </p>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* QR Code */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-6"
          >
            <div className="flex items-center gap-3 mb-6">
              <HiQrcode className="w-5 h-5 text-primary-400" />
              <h3 className="text-white font-semibold">Verification QR Code</h3>
            </div>

            {certificate.qrCode && (
              <div className="bg-white rounded-xl p-4 mb-4">
                <img 
                  src={certificate.qrCode} 
                  alt="QR Code" 
                  className="w-full h-auto"
                />
              </div>
            )}

            <p className="text-gray-400 text-sm text-center mb-4">
              Scan to verify authenticity
            </p>

            <button 
              onClick={downloadQRCode}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl 
              bg-white/5 text-gray-300 hover:bg-white/10 border border-white/10 transition-all"
            >
              <HiDownload className="w-4 h-4" />
              Download QR Code
            </button>
          </motion.div>

          {/* Access Key */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-dark-100/50 rounded-2xl border border-white/10 p-6"
          >
            <div className="flex items-center gap-3 mb-4">
              <HiKey className="w-5 h-5 text-yellow-400" />
              <h3 className="text-white font-semibold">Access Key</h3>
            </div>

            <p className="text-gray-400 text-sm mb-4">
              Required to verify the full certificate
            </p>

            <div className="bg-dark-200/50 rounded-xl p-3 mb-4">
              <code className={`text-sm font-mono ${showAccessKey ? 'text-yellow-400' : 'text-gray-500'}`}>
                {showAccessKey ? certificate.accessKey : '••••••••••••••••'}
              </code>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setShowAccessKey(!showAccessKey)}
                className="flex-1 py-2 rounded-lg bg-white/5 text-gray-300 hover:bg-white/10 
                  border border-white/10 text-sm transition-all"
              >
                {showAccessKey ? 'Hide' : 'Reveal'}
              </button>
              <button
                onClick={() => copyToClipboard(certificate.accessKey, 'Access key')}
                className="flex-1 py-2 rounded-lg bg-white/5 text-gray-300 hover:bg-white/10 
                  border border-white/10 text-sm transition-all"
              >
                Copy
              </button>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
};

export default CertificateDetails;
