import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link } from 'react-router-dom';
import { 
  HiSearch, 
  HiFilter, 
  HiDocumentText,
  HiCheckCircle,
  HiExclamationCircle,
  HiClock,
  HiEye,
  HiTrash,
  HiDownload,
  HiDotsVertical,
  HiRefresh,
  HiX,
  HiBan,
  HiDocumentDuplicate,
  HiShieldCheck
} from 'react-icons/hi';
import toast from 'react-hot-toast';
import api from '../../../services/api';

const ManageCertificates = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [selectedCerts, setSelectedCerts] = useState([]);
  const [certificates, setCertificates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewModal, setPreviewModal] = useState(null);
  const [revokeModal, setRevokeModal] = useState(null);
  const [reissueModal, setReissueModal] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');

  const fetchCertificates = async () => {
    setLoading(true);
    try {
      const result = await api.getCertificates();
      if (result.success) {
        setCertificates(result.data);
      }
    } catch (error) {
      console.error('Failed to fetch certificates:', error);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchCertificates();
  }, []);

  const filteredCertificates = certificates.filter(cert => {
    const matchesSearch = 
      cert.verificationSummary?.holderName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cert.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cert.certificateId?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFilter = filter === 'all' || cert.extractionStatus === filter;
    return matchesSearch && matchesFilter;
  });

  const toggleSelect = (id) => {
    setSelectedCerts(prev => 
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedCerts.length === filteredCertificates.length) {
      setSelectedCerts([]);
    } else {
      setSelectedCerts(filteredCertificates.map(c => c.certificateId));
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Are you sure you want to delete ${selectedCerts.length} certificate(s)?`)) {
      return;
    }
    
    try {
      for (const certId of selectedCerts) {
        await api.deleteCertificate(certId);
      }
      toast.success(`${selectedCerts.length} certificate(s) deleted`);
      setSelectedCerts([]);
      fetchCertificates();
    } catch (error) {
      toast.error('Failed to delete certificates');
    }
  };

  const handleRevoke = async () => {
    if (!revokeModal) return;
    
    setActionLoading(true);
    try {
      const result = await api.revokeCertificate(revokeModal.certificateId, revokeReason);
      if (result.success) {
        toast.success('Certificate revoked successfully');
        setRevokeModal(null);
        setRevokeReason('');
        fetchCertificates();
      } else {
        toast.error(result.message || 'Failed to revoke certificate');
      }
    } catch (error) {
      toast.error('Failed to revoke certificate');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReinstate = async (cert) => {
    if (!window.confirm('Reinstate this certificate? It will become active again.')) return;
    
    try {
      const result = await api.reinstateCertificate(cert.certificateId);
      if (result.success) {
        toast.success('Certificate reinstated successfully');
        fetchCertificates();
      } else {
        toast.error(result.message || 'Failed to reinstate certificate');
      }
    } catch (error) {
      toast.error('Failed to reinstate certificate');
    }
  };

  const handleReissue = async () => {
    if (!reissueModal) return;
    
    setActionLoading(true);
    try {
      const result = await api.reissueCertificate(reissueModal.certificateId);
      if (result.success) {
        toast.success(`Certificate reissued! New ID: ${result.data.newCertificateId}`);
        setReissueModal(null);
        fetchCertificates();
      } else {
        toast.error(result.message || 'Failed to reissue certificate');
      }
    } catch (error) {
      toast.error('Failed to reissue certificate');
    } finally {
      setActionLoading(false);
    }
  };

  const getStatusBadge = (cert) => {
    // Check document status first (revoked, superseded, etc.)
    if (cert.status === 'revoked') {
      return (
        <span className="px-2 py-1 rounded-lg text-xs font-medium bg-red-600/20 text-red-400">
          Revoked
        </span>
      );
    }
    if (cert.status === 'superseded') {
      return (
        <span className="px-2 py-1 rounded-lg text-xs font-medium bg-orange-600/20 text-orange-400">
          Superseded
        </span>
      );
    }
    
    // Fall back to extraction status
    const status = cert.extractionStatus;
    const styles = {
      completed: 'bg-accent-600/20 text-accent-400',
      pending: 'bg-yellow-600/20 text-yellow-400',
      processing: 'bg-blue-600/20 text-blue-400',
      failed: 'bg-red-600/20 text-red-400',
    };
    return (
      <span className={`px-2 py-1 rounded-lg text-xs font-medium ${styles[status] || styles.pending}`}>
        {status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Active'}
      </span>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <div className="w-12 h-12 mx-auto mb-4 border-4 border-primary-600/30 border-t-primary-600 rounded-full animate-spin"></div>
          <p className="text-gray-400">Loading certificates...</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white mb-2">Manage Documents</h1>
          <p className="text-gray-400">View, search, and manage all issued documents</p>
        </div>
        <button onClick={fetchCertificates} className="btn-secondary">
          <HiRefresh className="w-5 h-5 mr-2 inline" />
          Refresh
        </button>
      </div>

      {/* Actions Bar */}
      <div className="flex flex-col lg:flex-row gap-4 mb-6">
        <div className="flex-1 relative">
          <HiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, title, or ID..."
            className="input-field-dark pl-12 w-full"
          />
        </div>
        <div className="flex gap-2">
          {['all', 'completed', 'pending', 'failed'].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap ${
                filter === f
                  ? 'bg-primary-600 text-white'
                  : 'bg-white/5 text-gray-400 hover:text-white border border-white/10'
              }`}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Bulk Actions */}
      {selectedCerts.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-primary-600/10 border border-primary-500/20 rounded-xl p-4 mb-6 flex items-center justify-between"
        >
          <span className="text-primary-400">
            {selectedCerts.length} certificate(s) selected
          </span>
          <div className="flex gap-2">
            <button 
              onClick={() => setSelectedCerts([])}
              className="px-4 py-2 rounded-lg bg-white/10 text-gray-300 text-sm hover:bg-white/20"
            >
              Clear Selection
            </button>
            <button 
              onClick={handleDelete}
              className="px-4 py-2 rounded-lg bg-red-600/20 text-red-400 text-sm hover:bg-red-600/30 flex items-center gap-2"
            >
              <HiTrash className="w-4 h-4" />
              Delete
            </button>
          </div>
        </motion.div>
      )}

      {/* Table */}
      <div className="bg-dark-100/50 rounded-2xl border border-white/10 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-white/5">
                <th className="text-left px-4 py-4">
                  <input
                    type="checkbox"
                    checked={selectedCerts.length === filteredCertificates.length && filteredCertificates.length > 0}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded border-white/20 bg-white/5 text-primary-600"
                  />
                </th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">ID</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Holder</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Title</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Type</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Created</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Status</th>
                <th className="text-left px-4 py-4 text-gray-400 text-sm font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredCertificates.map((cert, index) => (
                <motion.tr
                  key={cert._id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: index * 0.05 }}
                  className="border-t border-white/5 hover:bg-white/5"
                >
                  <td className="px-4 py-4">
                    <input
                      type="checkbox"
                      checked={selectedCerts.includes(cert.certificateId)}
                      onChange={() => toggleSelect(cert.certificateId)}
                      className="w-4 h-4 rounded border-white/20 bg-white/5 text-primary-600"
                    />
                  </td>
                  <td className="px-4 py-4 text-white font-mono text-sm">{cert.certificateId}</td>
                  <td className="px-4 py-4">
                    <div>
                      <p className="text-white text-sm">{cert.verificationSummary?.holderName || 'Unknown'}</p>
                      <p className="text-gray-500 text-xs">{cert.primaryDetails?.documentType || 'N/A'}</p>
                    </div>
                  </td>
                  <td className="px-4 py-4 text-gray-300 text-sm max-w-[200px] truncate">{cert.title}</td>
                  <td className="px-4 py-4 text-gray-400 text-sm capitalize">{cert.primaryDetails?.documentType || 'general'}</td>
                  <td className="px-4 py-4 text-gray-400 text-sm">
                    {new Date(cert.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-4">{getStatusBadge(cert)}</td>
                  <td className="px-4 py-4">
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => setPreviewModal(cert)}
                        className="p-2 rounded-lg hover:bg-white/10 text-gray-400 hover:text-white"
                        title="Preview"
                      >
                        <HiEye className="w-4 h-4" />
                      </button>
                      <Link 
                        to={`/dashboard/certificates/${cert.certificateId}`}
                        className="p-2 rounded-lg hover:bg-primary-500/10 text-gray-400 hover:text-primary-400"
                        title="View Details"
                      >
                        <HiDocumentText className="w-4 h-4" />
                      </Link>
                      {/* Revoke/Reinstate buttons */}
                      {cert.status === 'revoked' ? (
                        <button 
                          onClick={() => handleReinstate(cert.certificateId)}
                          disabled={actionLoading === cert.certificateId}
                          className="p-2 rounded-lg hover:bg-green-500/10 text-gray-400 hover:text-green-400 disabled:opacity-50"
                          title="Reinstate Certificate"
                        >
                          <HiShieldCheck className="w-4 h-4" />
                        </button>
                      ) : cert.status !== 'superseded' && (
                        <button 
                          onClick={() => setRevokeModal(cert)}
                          disabled={actionLoading === cert.certificateId}
                          className="p-2 rounded-lg hover:bg-orange-500/10 text-gray-400 hover:text-orange-400 disabled:opacity-50"
                          title="Revoke Certificate"
                        >
                          <HiBan className="w-4 h-4" />
                        </button>
                      )}
                      {/* Reissue button */}
                      {cert.status !== 'superseded' && (
                        <button 
                          onClick={() => setReissueModal(cert)}
                          disabled={actionLoading === cert.certificateId}
                          className="p-2 rounded-lg hover:bg-blue-500/10 text-gray-400 hover:text-blue-400 disabled:opacity-50"
                          title="Reissue Certificate"
                        >
                          <HiDocumentDuplicate className="w-4 h-4" />
                        </button>
                      )}
                      <button 
                        onClick={async () => {
                          if (window.confirm('Delete this certificate?')) {
                            await api.deleteCertificate(cert.certificateId);
                            toast.success('Certificate deleted');
                            fetchCertificates();
                          }
                        }}
                        className="p-2 rounded-lg hover:bg-red-500/10 text-gray-400 hover:text-red-400"
                        title="Delete"
                      >
                        <HiTrash className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>

        {filteredCertificates.length === 0 && (
          <div className="text-center py-12">
            <HiDocumentText className="w-16 h-16 text-gray-600 mx-auto mb-4" />
            <h3 className="text-white text-lg font-medium mb-2">No certificates found</h3>
            <p className="text-gray-400">Try adjusting your search or filter criteria</p>
          </div>
        )}

        {/* Info */}
        <div className="px-4 py-4 border-t border-white/10 flex items-center justify-between">
          <p className="text-gray-400 text-sm">
            Showing {filteredCertificates.length} of {certificates.length} certificates
          </p>
        </div>
      </div>

      {/* Preview Modal */}
      <AnimatePresence>
        {previewModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
            onClick={() => setPreviewModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-dark-200 rounded-2xl max-w-4xl max-h-[90vh] w-full overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between p-4 border-b border-white/10">
                <div>
                  <h3 className="text-white font-semibold">{previewModal.title}</h3>
                  <p className="text-gray-400 text-sm font-mono">{previewModal.certificateId}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/dashboard/certificates/${previewModal.certificateId}`}
                    className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                  >
                    View Details
                  </Link>
                  <button
                    onClick={() => setPreviewModal(null)}
                    className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
                  >
                    <HiX className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Modal Content */}
              <div className="p-4 overflow-auto max-h-[calc(90vh-100px)] flex items-center justify-center bg-gray-900/50">
                {previewModal.previewUrl ? (
                  <img 
                    src={previewModal.previewUrl} 
                    alt={previewModal.title}
                    className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                  />
                ) : previewModal.filePath && previewModal.fileType ? (
                  previewModal.fileType === 'application/pdf' ? (
                    <iframe
                      src={api.getPreviewUrl(previewModal.certificateId)}
                      className="w-full h-[70vh] rounded-lg"
                      title={previewModal.title}
                    />
                  ) : previewModal.fileType?.startsWith('image/') ? (
                    <img 
                      src={api.getPreviewUrl(previewModal.certificateId)} 
                      alt={previewModal.title}
                      className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                    />
                  ) : previewModal.fileType === 'text/plain' ? (
                    <iframe
                      src={api.getPreviewUrl(previewModal.certificateId)}
                      className="w-full h-[70vh] rounded-lg bg-white"
                      title={previewModal.title}
                    />
                  ) : (
                    <div className="text-center py-20">
                      <HiDocumentText className="w-24 h-24 text-gray-600 mx-auto mb-4" />
                      <p className="text-gray-400">Preview not available for this file type</p>
                      <p className="text-gray-500 text-sm mt-2">{previewModal.fileType}</p>
                    </div>
                  )
                ) : (
                  <div className="text-center py-20">
                    <HiDocumentText className="w-24 h-24 text-gray-600 mx-auto mb-4" />
                    <p className="text-gray-400">Preview not available</p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Revoke Modal */}
      <AnimatePresence>
        {revokeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
            onClick={() => setRevokeModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-gray-900 border border-white/10 rounded-2xl max-w-md w-full overflow-hidden"
            >
              <div className="p-6">
                <div className="flex items-center gap-4 mb-4">
                  <div className="p-3 bg-orange-500/20 rounded-xl">
                    <HiBan className="w-6 h-6 text-orange-400" />
                  </div>
                  <div>
                    <h3 className="text-white font-semibold text-lg">Revoke Certificate</h3>
                    <p className="text-gray-400 text-sm">This action can be reversed</p>
                  </div>
                </div>
                <p className="text-gray-300 mb-4">
                  Are you sure you want to revoke certificate <span className="font-mono text-primary-400">{revokeModal.certificateId}</span>?
                </p>
                <div className="mb-4">
                  <label className="block text-gray-400 text-sm mb-2">Reason for revocation</label>
                  <textarea
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    placeholder="Enter reason for revoking this certificate..."
                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-primary-500 resize-none"
                    rows={3}
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      setRevokeModal(null);
                      setRevokeReason('');
                    }}
                    className="flex-1 px-4 py-3 bg-white/5 text-white rounded-xl hover:bg-white/10 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleRevoke(revokeModal.certificateId)}
                    disabled={actionLoading === revokeModal.certificateId}
                    className="flex-1 px-4 py-3 bg-orange-600 text-white rounded-xl hover:bg-orange-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {actionLoading === revokeModal.certificateId ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Revoking...
                      </>
                    ) : (
                      <>
                        <HiBan className="w-4 h-4" />
                        Revoke
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reissue Modal */}
      <AnimatePresence>
        {reissueModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
            onClick={() => setReissueModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-gray-900 border border-white/10 rounded-2xl max-w-md w-full overflow-hidden"
            >
              <div className="p-6">
                <div className="flex items-center gap-4 mb-4">
                  <div className="p-3 bg-blue-500/20 rounded-xl">
                    <HiDocumentDuplicate className="w-6 h-6 text-blue-400" />
                  </div>
                  <div>
                    <h3 className="text-white font-semibold text-lg">Reissue Certificate</h3>
                    <p className="text-gray-400 text-sm">Create a new version of this certificate</p>
                  </div>
                </div>
                <p className="text-gray-300 mb-4">
                  This will create a new certificate based on <span className="font-mono text-primary-400">{reissueModal.certificateId}</span> and mark the original as superseded.
                </p>
                <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-4 mb-4">
                  <p className="text-blue-300 text-sm">
                    <strong>Note:</strong> The new certificate will have a new ID and timestamp. The original certificate will remain viewable but marked as superseded.
                  </p>
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => setReissueModal(null)}
                    className="flex-1 px-4 py-3 bg-white/5 text-white rounded-xl hover:bg-white/10 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleReissue(reissueModal.certificateId)}
                    disabled={actionLoading === reissueModal.certificateId}
                    className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {actionLoading === reissueModal.certificateId ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Reissuing...
                      </>
                    ) : (
                      <>
                        <HiDocumentDuplicate className="w-4 h-4" />
                        Reissue
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ManageCertificates;
