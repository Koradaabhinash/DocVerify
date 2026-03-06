/**
 * Public Verification Page
 * Allows anyone to verify a document by ID, QR scan, or QR upload
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { motion, AnimatePresence } from 'framer-motion';
import { useDropzone } from 'react-dropzone';
import { Html5Qrcode } from 'html5-qrcode';
import {
  HiCheckCircle,
  HiXCircle,
  HiSearch,
  HiDocumentText,
  HiShieldCheck,
  HiClock,
  HiUser,
  HiCalendar,
  HiFingerPrint,
  HiExternalLink,
  HiArrowLeft,
  HiQrcode,
  HiCamera,
  HiUpload,
  HiPhotograph,
  HiSwitchHorizontal,
  HiKey,
  HiMail,
  HiLockOpen,
  HiDownload
} from 'react-icons/hi';
import api from '../services/api';
import Logo from '../components/Logo';

const VerifyPage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isLoggedIn = api.isAuthenticated();
  const accessKey = searchParams.get('key');
  const { isAuthenticated, user } = useAuth();

  const [verificationMode, setVerificationMode] = useState('manual'); // 'manual', 'scan', 'upload'
  const [documentId, setDocumentId] = useState(id || '');
  const [accessKeyInput, setAccessKeyInput] = useState(accessKey || '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  
  // Request access modal state
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestType, setRequestType] = useState('protected_fields'); // 'protected_fields' or 'document_download'
  const [requestForm, setRequestForm] = useState({
    requesterName: '',
    requesterEmail: '',
    requesterOrganization: '',
    message: ''
  });
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestSuccess, setRequestSuccess] = useState(false);
  const [requestError, setRequestError] = useState(null);

  // Refs for QR scanner
  const html5QrCodeRef = useRef(null);
  const scannerRef = useRef(null);

  // Auto-verify if ID is in URL
  useEffect(() => {
    if (id) {
      handleVerify();
    }
  }, [id]);

  // Cleanup QR scanner on unmount
  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current) {
        html5QrCodeRef.current.stop().catch(() => {});
        html5QrCodeRef.current.clear().catch(() => {});
      }
    };
  }, []);

  // Stop scanning when switching away from scan mode
  useEffect(() => {
    if (verificationMode !== 'scan' && isScanning) {
      stopScanning();
    }
  }, [verificationMode]);

  const handleVerify = async (e, directId, directKey) => {
    if (e) e.preventDefault();
    
    const idToVerify = directId || documentId.trim();
    const keyToVerify = directKey !== undefined ? directKey : accessKeyInput.trim();
    
    if (!idToVerify) {
      setError('Please enter a document ID');
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const response = await api.verify(idToVerify, keyToVerify || undefined);
      
      if (response.success) {
        setResult({
          isValid: true,
          certificate: response.data,
          blockchainVerified: response.blockchainVerified,
          accessLevel: response.accessLevel,
          fullAccess: response.data?.fullAccess || false
        });
      } else {
        setError(response.message || 'Document not found or invalid');
      }
    } catch (err) {
      setError(err.message || 'Verification failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const resetVerification = () => {
    setDocumentId('');
    setAccessKeyInput('');
    setResult(null);
    setError(null);
    setVerificationMode('manual');
    stopScanning();
  };

  // Request full access from document owner
  const handleRequestAccess = async (e) => {
    e.preventDefault();
    
    if (!requestForm.requesterName.trim() || !requestForm.requesterEmail.trim()) {
      setRequestError('Name and email are required');
      return;
    }

    setRequestLoading(true);
    setRequestError(null);

    try {
      const response = await api.requestFullAccess(result.certificate.certificateId, {
        ...requestForm,
        requestType // 'protected_fields' or 'document_download'
      });
      
      if (response.success) {
        setRequestSuccess(true);
        setTimeout(() => {
          setShowRequestModal(false);
          setRequestSuccess(false);
          setRequestForm({ requesterName: '', requesterEmail: '', requesterOrganization: '', message: '' });
          setRequestType('protected_fields');
        }, 3000);
      } else {
        setRequestError(response.message || 'Failed to send request');
      }
    } catch (err) {
      setRequestError(err.message || 'Failed to send request');
    } finally {
      setRequestLoading(false);
    }
  };

  const getRequestTypeInfo = () => {
    if (requestType === 'document_download') {
      return {
        icon: HiDownload,
        title: 'Request Document Download',
        subtitle: 'Ask the owner for the original document file',
        iconBg: 'bg-accent-600/20',
        iconColor: 'text-accent-400',
        placeholder: 'Why do you need to download this document?'
      };
    }
    return {
      icon: HiLockOpen,
      title: 'Request Full Access',
      subtitle: 'Get access to protected fields and details',
      iconBg: 'bg-primary-600/20',
      iconColor: 'text-primary-400',
      placeholder: 'Why do you need access to the protected information?'
    };
  };

  // QR Code Scanning Functions
  const startScanning = async () => {
    setIsScanning(true);
    setError(null);
    
    try {
      // Check if camera access is supported
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera not supported on this device/browser');
      }
      
      // Wait for DOM to be ready
      await new Promise(resolve => setTimeout(resolve, 100));
      
      const scannerElement = document.getElementById('qr-scanner');
      if (!scannerElement) {
        throw new Error('Scanner element not found');
      }
      
      html5QrCodeRef.current = new Html5Qrcode("qr-scanner");
      await html5QrCodeRef.current.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1.0
        },
        onScanSuccess,
        onScanFailure
      );
    } catch (err) {
      console.error('Camera scan error:', err);
      let errorMessage = 'Unable to access camera.';
      
      if (err.message.includes('Permission denied') || err.name === 'NotAllowedError') {
        errorMessage = 'Camera permission denied. Please allow camera access and try again.';
      } else if (err.message.includes('NotFoundError') || err.name === 'NotFoundError') {
        errorMessage = 'No camera found on this device.';
      } else if (err.message.includes('NotSupportedError') || err.name === 'NotSupportedError') {
        errorMessage = 'Camera not supported on this device/browser.';
      } else if (err.message.includes('Scanner element not found')) {
        errorMessage = 'Scanner interface not ready. Please refresh the page.';
      } else if (err.message.includes('Camera not supported')) {
        errorMessage = err.message;
      }
      
      setError(errorMessage);
      setIsScanning(false);
    }
  };

  const stopScanning = async () => {
    if (html5QrCodeRef.current) {
      try {
        await html5QrCodeRef.current.stop();
        await html5QrCodeRef.current.clear();
      } catch (err) {
        console.error('Error stopping scanner:', err);
      }
      html5QrCodeRef.current = null;
    }
    setIsScanning(false);
  };

  const onScanFailure = (error) => {
    // Ignore scan failures, they're normal
    console.debug('Scan failure:', error);
  };

  const onScanSuccess = async (decodedText) => {
    await stopScanning();

    try {
      // Try to parse as JSON first (our QR format)
      const qrData = JSON.parse(decodedText);
      if (qrData.certificateId) {
        setDocumentId(qrData.certificateId);
        if (qrData.accessKey) {
          setAccessKeyInput(qrData.accessKey);
        }
        setVerificationMode('manual');
        // Verify directly with parsed values
        handleVerify(null, qrData.certificateId, qrData.accessKey || '');
      } else {
        // JSON but no certificateId, try as URL or plain text
        const certId = extractCertIdFromText(decodedText);
        setDocumentId(certId);
        setVerificationMode('manual');
        handleVerify(null, certId, '');
      }
    } catch {
      // Not JSON, could be URL or plain certificate ID
      const certId = extractCertIdFromText(decodedText);
      setDocumentId(certId);
      setVerificationMode('manual');
      handleVerify(null, certId, '');
    }
  };

  // Helper to extract certificate ID from URL or plain text
  const extractCertIdFromText = (text) => {
    // Check if it's a URL containing /verify/
    const urlMatch = text.match(/\/verify\/([A-Za-z0-9\-]+)/);
    if (urlMatch) return urlMatch[1];
    return text.trim();
  };

  // QR Image Upload Handler
  const onDrop = useCallback(async (acceptedFiles) => {
    if (acceptedFiles.length === 0) return;

    const file = acceptedFiles[0];
    setLoading(true);
    setError(null);

    try {
      const html5QrCode = new Html5Qrcode("qr-reader-hidden");
      const decodedText = await html5QrCode.scanFile(file, false);
      await html5QrCode.clear();

      // Parse QR data
      try {
        const qrData = JSON.parse(decodedText);
        if (qrData.certificateId) {
          setDocumentId(qrData.certificateId);
          if (qrData.accessKey) {
            setAccessKeyInput(qrData.accessKey);
          }
          setVerificationMode('manual');
          handleVerify(null, qrData.certificateId, qrData.accessKey || '');
        } else {
          const certId = extractCertIdFromText(decodedText);
          setDocumentId(certId);
          setVerificationMode('manual');
          handleVerify(null, certId, '');
        }
      } catch {
        const certId = extractCertIdFromText(decodedText);
        setDocumentId(certId);
        setVerificationMode('manual');
        handleVerify(null, certId, '');
      }
    } catch (error) {
      console.error('QR scan error:', error);
      setError('Could not read QR code from image. Please make sure the image contains a clear QR code and try again.');
      setLoading(false);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/*': ['.jpeg', '.jpg', '.png', '.webp', '.gif'] },
    maxFiles: 1,
    maxSize: 10 * 1024 * 1024, // 10MB
  });

  return (
    <div className="min-h-screen relative">
      {/* Header */}
      <header className="border-b border-white/10 bg-dark-200/50 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <Logo size="sm" />
            <span className="text-xl font-bold text-white">DocVerify</span>
          </Link>
          <Link 
            to="/"
            className="flex items-center gap-2 text-gray-400 hover:text-white transition-colors"
          >
            <HiArrowLeft className="w-4 h-4" />
            Back to Home
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-12">
        {/* Title Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-12"
        >
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br from-primary-600 to-accent-600 mb-6">
            <HiShieldCheck className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-4xl font-bold text-white mb-4">Document Verification</h1>
          <p className="text-gray-400 text-lg max-w-2xl mx-auto">
            Verify the authenticity of any document issued through DocVerify using multiple methods:
            manual entry, camera scan, or QR code upload.
          </p>
        </motion.div>

        {/* Verification Form */}
        {!result && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-dark-100/50 backdrop-blur-xl rounded-2xl border border-white/10 p-8 mb-8"
          >
            {/* Verification Mode Tabs */}
            <div className="flex gap-2 mb-6 p-1 bg-dark-200/50 rounded-xl">
              {[
                { id: 'manual', label: 'Manual Entry', icon: HiFingerPrint },
                { id: 'scan', label: 'Scan QR', icon: HiCamera },
                { id: 'upload', label: 'Upload QR', icon: HiUpload }
              ].map((mode) => (
                <button
                  key={mode.id}
                  onClick={() => {
                    setVerificationMode(mode.id);
                    setError(null);
                    if (mode.id !== 'scan') {
                      stopScanning();
                    }
                  }}
                  className={`flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-lg text-sm font-medium transition-all ${
                    verificationMode === mode.id
                      ? 'bg-primary-600 text-white shadow-lg'
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <mode.icon className="w-4 h-4" />
                  {mode.label}
                </button>
              ))}
            </div>

            {/* Manual Entry Mode */}
            {verificationMode === 'manual' && (
              <motion.form
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                onSubmit={handleVerify}
                className="space-y-6"
              >
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Document ID <span className="text-red-400">*</span>
                  </label>
                  <div className="relative">
                    <HiFingerPrint className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                    <input
                      type="text"
                      value={documentId}
                      onChange={(e) => setDocumentId(e.target.value)}
                      placeholder="Enter document ID (e.g., DOC-ABC12345)"
                      className="w-full bg-dark-200 border border-white/10 rounded-xl py-4 pl-12 pr-4
                        text-white placeholder-gray-500 focus:outline-none focus:border-primary-500
                        focus:ring-2 focus:ring-primary-500/20 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Access Key <span className="text-gray-500">(optional - for full details)</span>
                  </label>
                  <input
                    type="text"
                    value={accessKeyInput}
                    onChange={(e) => setAccessKeyInput(e.target.value)}
                    placeholder="Enter access key if you have one"
                    className="w-full bg-dark-200 border border-white/10 rounded-xl py-4 px-4
                      text-white placeholder-gray-500 focus:outline-none focus:border-primary-500
                      focus:ring-2 focus:ring-primary-500/20 transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full btn-primary py-4 text-lg font-semibold flex items-center justify-center gap-3"
                >
                  {loading ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    <>
                      <HiSearch className="w-5 h-5" />
                      Verify Document
                    </>
                  )}
                </button>
              </motion.form>
            )}

            {/* Camera Scan Mode */}
            {verificationMode === 'scan' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="space-y-6"
              >
                <div className="text-center">
                  <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary-600/20 mb-4">
                    <HiCamera className="w-8 h-8 text-primary-400" />
                  </div>
                  <h3 className="text-lg font-semibold text-white mb-2">Scan QR Code</h3>
                  <p className="text-gray-400 text-sm mb-6">
                    Point your camera at a DocVerify QR code to automatically verify the document
                  </p>
                </div>

                {!isScanning ? (
                  <button
                    onClick={startScanning}
                    className="w-full btn-primary py-4 text-lg font-semibold flex items-center justify-center gap-3"
                  >
                    <HiCamera className="w-5 h-5" />
                    Start Camera Scan
                  </button>
                ) : (
                  <div className="space-y-4">
                    <div
                      id="qr-scanner"
                      ref={scannerRef}
                      className="w-full max-w-md mx-auto rounded-xl overflow-hidden border border-white/10 bg-black"
                      style={{ minHeight: '300px' }}
                    />
                    <button
                      onClick={stopScanning}
                      className="w-full btn-secondary py-3"
                    >
                      Stop Scanning
                    </button>
                  </div>
                )}

                <div className="text-center text-sm text-gray-500">
                  <p>Make sure the QR code is well-lit and fits within the scan area</p>
                  <p className="mt-1">Camera access requires HTTPS or localhost</p>
                </div>
              </motion.div>
            )}

            {/* QR Upload Mode */}
            {verificationMode === 'upload' && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="space-y-6"
              >
                <div className="text-center">
                  <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary-600/20 mb-4">
                    <HiUpload className="w-8 h-8 text-primary-400" />
                  </div>
                  <h3 className="text-lg font-semibold text-white mb-2">Upload QR Code Image</h3>
                  <p className="text-gray-400 text-sm mb-6">
                    Upload an image containing a DocVerify QR code to verify the document
                  </p>
                </div>

                <div
                  {...getRootProps()}
                  className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
                    isDragActive
                      ? 'border-primary-500 bg-primary-500/10'
                      : 'border-white/20 hover:border-primary-500/50'
                  }`}
                >
                  <input {...getInputProps()} />
                  <HiPhotograph className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                  {isDragActive ? (
                    <p className="text-primary-400 font-medium">Drop the QR code image here...</p>
                  ) : (
                    <div>
                      <p className="text-white font-medium mb-2">
                        Drag & drop a QR code image here, or click to browse
                      </p>
                      <p className="text-gray-500 text-sm">
                        Supports JPG, PNG, WebP (max 10MB)
                      </p>
                    </div>
                  )}
                </div>

                {loading && (
                  <div className="text-center py-4">
                    <div className="w-8 h-8 border-4 border-primary-600/30 border-t-primary-600 rounded-full animate-spin mx-auto mb-2" />
                    <p className="text-gray-400">Processing QR code...</p>
                  </div>
                )}
              </motion.div>
            )}

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400"
              >
                <HiXCircle className="w-5 h-5 flex-shrink-0" />
                <span>{error}</span>
              </motion.div>
            )}
          </motion.div>
        )}

        {/* Verification Result */}
        {result && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="space-y-6"
          >
            {/* Status Card */}
            <div className={`p-8 rounded-2xl border ${
              result.isValid 
                ? 'bg-green-500/10 border-green-500/30' 
                : 'bg-red-500/10 border-red-500/30'
            }`}>
              <div className="flex items-center gap-4 mb-4">
                {result.isValid ? (
                  <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center">
                    <HiCheckCircle className="w-10 h-10 text-green-400" />
                  </div>
                ) : (
                  <div className="w-16 h-16 rounded-full bg-red-500/20 flex items-center justify-center">
                    <HiXCircle className="w-10 h-10 text-red-400" />
                  </div>
                )}
                <div>
                  <h2 className={`text-2xl font-bold ${result.isValid ? 'text-green-400' : 'text-red-400'}`}>
                    {result.isValid ? 'Document Verified' : 'Verification Failed'}
                  </h2>
                  <p className="text-gray-400">
                    {result.isValid 
                      ? 'This document is authentic and valid'
                      : 'This document could not be verified'}
                  </p>
                </div>
              </div>
            </div>

            {/* Document Details */}
            {result.isValid && result.certificate && (
              <div className="bg-dark-100/50 backdrop-blur-xl rounded-2xl border border-white/10 p-8">
                <h3 className="text-lg font-semibold text-white mb-6 flex items-center gap-2">
                  <HiDocumentText className="w-5 h-5 text-primary-400" />
                  Document Details
                </h3>
                
                <div className="grid md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div>
                      <p className="text-gray-500 text-sm">Document Title</p>
                      <p className="text-white font-medium">{result.certificate.title || 'N/A'}</p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-sm">Document ID</p>
                      <p className="text-white font-mono">{result.certificate.certificateId}</p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-sm">Issued To</p>
                      <p className="text-white">
                        {result.certificate.verificationSummary?.holderName || 
                         result.certificate.primaryDetails?.fields?.holderName ||
                         result.certificate.primaryDetails?.fields?.name ||
                         result.certificate.fields?.holderName ||
                         result.certificate.fields?.name ||
                         result.certificate.recipientName || 
                         result.certificate.recipientEmail || 'N/A'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-sm">Status</p>
                      <p className={`font-medium ${
                        result.certificate.status === 'active' ? 'text-green-400' :
                        result.certificate.status === 'revoked' ? 'text-red-400' :
                        result.certificate.status === 'expired' ? 'text-yellow-400' :
                        'text-gray-400'
                      }`}>
                        {result.certificate.status?.toUpperCase() || 'ACTIVE'}
                      </p>
                    </div>
                  </div>
                  
                  <div className="space-y-4">
                    <div>
                      <p className="text-gray-500 text-sm">Issue Date</p>
                      <p className="text-white">
                        {result.certificate.createdAt 
                          ? new Date(result.certificate.createdAt).toLocaleDateString('en-US', {
                              year: 'numeric',
                              month: 'long',
                              day: 'numeric'
                            })
                          : 'N/A'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-sm">Issuing Authority</p>
                      <p className="text-white">
                        {result.certificate.verificationSummary?.issuingAuthority || 
                         result.certificate.primaryDetails?.fields?.issuingAuthority ||
                         result.certificate.fields?.issuingAuthority || 'N/A'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-sm">Document Hash</p>
                      <p className="text-white font-mono text-sm break-all">
                        {result.certificate.documentHash?.slice(0, 32)}...
                      </p>
                    </div>
                    {result.blockchainVerified && (
                      <div className="flex items-center gap-2 text-green-400">
                        <HiShieldCheck className="w-5 h-5" />
                        <span className="text-sm font-medium">Blockchain Verified</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Extracted Fields from AI */}
                {(() => {
                  // Get fields from multiple possible sources
                  const extractedFields = result.certificate.fields || 
                                          result.certificate.primaryDetails?.fields || {};
                  // Filter out object values (but keep null) - note: typeof null === 'object' in JS!
                  // Also filter out internal/metadata fields
                  const skipFields = ['confidenceScore', 'integrityHash'];
                  const fieldEntries = Object.entries(extractedFields).filter(([key, v]) => 
                    !skipFields.includes(key) && (v === null || typeof v !== 'object')
                  );
                  
                  return fieldEntries.length > 0 && (
                    <div className="mt-6 pt-6 border-t border-white/10">
                      <h4 className="text-white font-medium mb-4 flex items-center gap-2">
                        <HiFingerPrint className="w-4 h-4 text-accent-400" />
                        Extracted Document Fields
                      </h4>
                      <div className="grid md:grid-cols-2 gap-4">
                        {fieldEntries.map(([key, value]) => (
                          <div key={key} className="bg-white/5 rounded-lg p-3">
                            <p className="text-gray-500 text-xs capitalize">{key.replace(/([A-Z])/g, ' $1').trim()}</p>
                            <p className={`text-sm ${value && value !== 'Not detected' && value !== 'N/A' ? 'text-white' : 'text-gray-500 italic'}`}>
                              {value || 'Not detected'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Verification Summary */}
                {result.certificate.verificationSummary && (
                  <div className="mt-6 pt-6 border-t border-white/10">
                    <h4 className="text-white font-medium mb-4 flex items-center gap-2">
                      <HiShieldCheck className="w-4 h-4 text-primary-400" />
                      Verification Summary
                    </h4>
                    <div className="grid md:grid-cols-2 gap-4">
                      {Object.entries(result.certificate.verificationSummary)
                        .filter(([_, value]) => value && value !== 'Not detected' && value !== 'Not specified' && (value === null || typeof value !== 'object'))
                        .map(([key, value]) => (
                          <div key={key} className="bg-white/5 rounded-lg p-3">
                            <p className="text-gray-500 text-xs capitalize">{key.replace(/([A-Z])/g, ' $1').trim()}</p>
                            <p className="text-white text-sm">{String(value)}</p>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Full Access Indicator */}
                {result.fullAccess && (
                  <div className="mt-4 p-4 bg-green-500/10 border border-green-500/20 rounded-lg">
                    <p className="text-green-400 text-sm flex items-center gap-2">
                      <HiShieldCheck className="w-4 h-4" />
                      Full Access Granted - All document fields are visible
                    </p>
                  </div>
                )}

                {/* Note about hidden fields - only show if NOT full access and hasMoreFields */}
                {!result.fullAccess && result.certificate.hasMoreFields && (
                  <div className="mt-4 p-4 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
                    <div className="flex items-center justify-between gap-4">
                      <p className="text-yellow-400 text-sm flex items-center gap-2">
                        <HiKey className="w-4 h-4" />
                        Some fields are protected. Enter the access key for full details.
                      </p>
                      {isLoggedIn ? (
                        <button
                          onClick={() => setShowRequestModal(true)}
                          className="flex items-center gap-2 px-4 py-2 bg-primary-600 hover:bg-primary-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          <HiMail className="w-4 h-4" />
                          Request Full Access
                        </button>
                      ) : (
                        <Link
                          to="/register"
                          className="flex items-center gap-2 px-4 py-2 bg-primary-600 hover:bg-primary-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          <HiUser className="w-4 h-4" />
                          Register to Request Access
                        </Link>
                      )}
                    </div>
                  </div>
                )}

                {/* Preview if available */}
                {result.certificate.previewUrl && (
                  <div className="mt-6 pt-6 border-t border-white/10">
                    <p className="text-gray-500 text-sm mb-4">Document Preview</p>
                    <img 
                      src={result.certificate.previewUrl} 
                      alt="Document Preview"
                      className="max-w-full rounded-xl border border-white/10"
                    />
                  </div>
                )}

                {/* Download button for full access */}
                {result.fullAccess && result.certificate.fileInfo?.downloadAvailable && (
                  <div className="mt-6 pt-6 border-t border-white/10">
                    <a
                      href={`${import.meta.env.VITE_API_URL || 'http://localhost:5000/api'}/download/${result.certificate.certificateId}?accessKey=${accessKeyInput}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-3 p-4 bg-gradient-to-r from-green-600/20 to-green-500/10 
                        border border-green-500/30 rounded-xl text-green-400 hover:bg-green-600/30 transition-all group"
                    >
                      <div className="w-10 h-10 rounded-lg bg-green-600/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                        <HiDownload className="w-5 h-5" />
                      </div>
                      <div className="text-left">
                        <p className="font-medium">Download Original Document</p>
                        <p className="text-green-400/70 text-xs">{result.certificate.fileInfo?.originalFilename}</p>
                      </div>
                    </a>
                  </div>
                )}

                {/* Request Actions from Owner - only show if NOT full access */}
                {!result.fullAccess && (
                  <div className="mt-6 pt-6 border-t border-white/10">
                    <h4 className="text-white font-medium mb-4 flex items-center gap-2">
                      <HiMail className="w-4 h-4 text-primary-400" />
                      Request from Document Owner
                    </h4>
                    {isLoggedIn ? (
                      <div className="grid sm:grid-cols-2 gap-4">
                        <button
                          onClick={() => {
                            setRequestType('protected_fields');
                            setShowRequestModal(true);
                          }}
                          className="flex items-center justify-center gap-3 p-4 bg-gradient-to-r from-yellow-600/20 to-yellow-500/10 
                            border border-yellow-500/30 rounded-xl text-yellow-400 hover:bg-yellow-600/30 transition-all group"
                        >
                          <div className="w-10 h-10 rounded-lg bg-yellow-600/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                            <HiKey className="w-5 h-5" />
                          </div>
                          <div className="text-left">
                            <p className="font-medium">Request Protected Fields</p>
                            <p className="text-yellow-400/70 text-xs">Get access to restricted information</p>
                          </div>
                        </button>

                        <button
                          onClick={() => {
                            setRequestType('document_download');
                            setShowRequestModal(true);
                          }}
                          className="flex items-center justify-center gap-3 p-4 bg-gradient-to-r from-primary-600/20 to-primary-500/10 
                            border border-primary-500/30 rounded-xl text-primary-400 hover:bg-primary-600/30 transition-all group"
                        >
                          <div className="w-10 h-10 rounded-lg bg-primary-600/20 flex items-center justify-center group-hover:scale-110 transition-transform">
                            <HiDownload className="w-5 h-5" />
                          </div>
                          <div className="text-left">
                            <p className="font-medium">Request Document Download</p>
                            <p className="text-primary-400/70 text-xs">Ask owner for the original file</p>
                          </div>
                        </button>
                      </div>
                    ) : (
                      <div className="p-6 bg-dark-200/50 rounded-xl border border-white/10 text-center">
                        <HiUser className="w-10 h-10 text-gray-400 mx-auto mb-3" />
                        <p className="text-white font-medium mb-2">Registration Required</p>
                        <p className="text-gray-400 text-sm mb-4">
                          You need to be registered and logged in to request access to this document.
                        </p>
                        <div className="flex gap-3 justify-center">
                          <Link
                            to="/login"
                            className="px-6 py-2.5 bg-white/5 hover:bg-white/10 text-gray-300 font-medium rounded-lg transition-colors"
                          >
                            Sign In
                          </Link>
                          <Link
                            to="/register"
                            className="px-6 py-2.5 bg-primary-600 hover:bg-primary-500 text-white font-medium rounded-lg transition-colors"
                          >
                            Register Now
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-4">
              <button
                onClick={resetVerification}
                className="flex-1 btn-secondary py-3"
              >
                Verify Another Document
              </button>
              <Link
                to="/"
                className="flex-1 btn-primary py-3 text-center"
              >
                Back to Home
              </Link>
            </div>
          </motion.div>
        )}

        {/* Info Section */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3 }}
          className="mt-12 grid md:grid-cols-3 gap-6"
        >
          {[
            {
              icon: HiQrcode,
              title: 'Multiple Verification Methods',
              description: 'Verify documents manually, scan QR codes with camera, or upload QR images'
            },
            {
              icon: HiShieldCheck,
              title: 'Secure Verification',
              description: 'All documents are verified against our blockchain-backed database'
            },
            {
              icon: HiClock,
              title: 'Instant Results',
              description: 'Get verification results in seconds with detailed document info'
            }
          ].map((item, i) => (
            <div key={i} className="p-6 bg-dark-100/30 rounded-xl border border-white/5">
              <item.icon className="w-8 h-8 text-primary-400 mb-3" />
              <h3 className="text-white font-medium mb-2">{item.title}</h3>
              <p className="text-gray-500 text-sm">{item.description}</p>
            </div>
          ))}
        </motion.div>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10 mt-20 py-8">
        <div className="max-w-7xl mx-auto px-4 text-center text-gray-500 text-sm">
          © 2026 DocVerify. All rights reserved. Powered by blockchain technology.
        </div>
      </footer>

      {/* Hidden QR reader for image processing */}
      <div id="qr-reader-hidden" style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', opacity: 0 }}></div>

      {/* Request Full Access Modal */}
      <AnimatePresence>
        {showRequestModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
            onClick={() => !requestLoading && setShowRequestModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-dark-100 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {(() => {
                const typeInfo = getRequestTypeInfo();
                const IconComponent = typeInfo.icon;

                // Auth gate for document download requests
                if (requestType === 'document_download' && !isAuthenticated) {
                  return (
                    <div className="text-center py-6">
                      <div className="w-16 h-16 rounded-full bg-yellow-500/20 flex items-center justify-center mx-auto mb-4">
                        <HiKey className="w-8 h-8 text-yellow-400" />
                      </div>
                      <h3 className="text-xl font-semibold text-white mb-2">Account Required</h3>
                      <p className="text-gray-400 text-sm mb-6">
                        Requesting a full document download requires a DocVerify account so the owner can verify your identity. Verification itself doesn't need an account.
                      </p>
                      <div className="flex gap-3">
                        <Link
                          to={`/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                          className="flex-1 py-2.5 px-4 bg-primary-600 hover:bg-primary-500 text-white font-medium rounded-lg transition-colors text-sm text-center"
                          onClick={() => setShowRequestModal(false)}
                        >
                          Sign In
                        </Link>
                        <Link
                          to="/register"
                          className="flex-1 py-2.5 px-4 bg-white/5 hover:bg-white/10 text-gray-300 font-medium rounded-lg transition-colors text-sm text-center"
                          onClick={() => setShowRequestModal(false)}
                        >
                          Create Account
                        </Link>
                      </div>
                      <button
                        onClick={() => setShowRequestModal(false)}
                        className="mt-3 text-xs text-gray-500 hover:text-gray-400 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  );
                }

                return requestSuccess ? (
                  <div className="text-center py-8">
                    <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center mx-auto mb-4">
                      <HiCheckCircle className="w-10 h-10 text-green-400" />
                    </div>
                    <h3 className="text-xl font-semibold text-white mb-2">Request Sent!</h3>
                    <p className="text-gray-400">
                      The document owner has been notified via email. They will contact you at <span className="text-white font-medium">{requestForm.requesterEmail}</span> if they approve your request.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-3 mb-6">
                      <div className={`w-12 h-12 rounded-xl ${typeInfo.iconBg} flex items-center justify-center`}>
                        <IconComponent className={`w-6 h-6 ${typeInfo.iconColor}`} />
                      </div>
                      <div>
                        <h3 className="text-lg font-semibold text-white">{typeInfo.title}</h3>
                        <p className="text-gray-400 text-sm">{typeInfo.subtitle}</p>
                      </div>
                    </div>

                    {/* Request Type Indicator */}
                    <div className="mb-4 p-3 bg-dark-200/50 rounded-lg border border-white/5">
                      <p className="text-gray-400 text-xs mb-1">Request Type</p>
                      <p className="text-white text-sm font-medium flex items-center gap-2">
                        {requestType === 'document_download' ? (
                          <><HiDownload className="w-4 h-4 text-accent-400" /> Document Download Request</>
                        ) : (
                          <><HiKey className="w-4 h-4 text-yellow-400" /> Protected Fields Access Request</>
                        )}
                      </p>
                    </div>

                    <form onSubmit={handleRequestAccess} className="space-y-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1">
                          Your Name <span className="text-red-400">*</span>
                        </label>
                        <input
                          type="text"
                          value={requestForm.requesterName}
                          onChange={(e) => setRequestForm(prev => ({ ...prev, requesterName: e.target.value }))}
                          placeholder="Enter your full name"
                          className="w-full bg-dark-200 border border-white/10 rounded-lg py-2.5 px-4
                            text-white placeholder-gray-500 focus:outline-none focus:border-primary-500 text-sm"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1">
                          Your Email <span className="text-red-400">*</span>
                        </label>
                        <input
                          type="email"
                          value={requestForm.requesterEmail}
                          onChange={(e) => setRequestForm(prev => ({ ...prev, requesterEmail: e.target.value }))}
                          placeholder="your@email.com"
                          className="w-full bg-dark-200 border border-white/10 rounded-lg py-2.5 px-4
                            text-white placeholder-gray-500 focus:outline-none focus:border-primary-500 text-sm"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1">
                          Organization <span className="text-gray-500">(optional)</span>
                        </label>
                        <input
                          type="text"
                          value={requestForm.requesterOrganization}
                          onChange={(e) => setRequestForm(prev => ({ ...prev, requesterOrganization: e.target.value }))}
                          placeholder="Company or institution name"
                          className="w-full bg-dark-200 border border-white/10 rounded-lg py-2.5 px-4
                            text-white placeholder-gray-500 focus:outline-none focus:border-primary-500 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1">
                          Message <span className="text-gray-500">(optional)</span>
                        </label>
                        <textarea
                          value={requestForm.message}
                          onChange={(e) => setRequestForm(prev => ({ ...prev, message: e.target.value }))}
                          placeholder={typeInfo.placeholder}
                          rows={3}
                          className="w-full bg-dark-200 border border-white/10 rounded-lg py-2.5 px-4
                            text-white placeholder-gray-500 focus:outline-none focus:border-primary-500 text-sm resize-none"
                        />
                      </div>

                    {requestError && (
                      <div className="flex items-center gap-2 p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-sm">
                        <HiXCircle className="w-4 h-4 flex-shrink-0" />
                        <span>{requestError}</span>
                      </div>
                    )}

                    <div className="flex gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowRequestModal(false)}
                        disabled={requestLoading}
                        className="flex-1 py-2.5 px-4 bg-white/5 hover:bg-white/10 text-gray-300 font-medium rounded-lg transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={requestLoading}
                        className="flex-1 py-2.5 px-4 bg-primary-600 hover:bg-primary-500 text-white font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                      >
                        {requestLoading ? (
                          <>
                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Sending...
                          </>
                        ) : (
                          <>
                            <HiMail className="w-4 h-4" />
                            Send Request
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </>
              );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default VerifyPage;
