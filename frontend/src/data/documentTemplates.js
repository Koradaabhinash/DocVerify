// Document Templates Data
// Contains templates for Student ID, Bills, Certificates, and Access Passes

export const DOCUMENT_TYPES = {
  STUDENT_ID: 'student_id',
  BILL: 'bill',
  CERTIFICATE: 'certificate',
  ACCESS_PASS: 'access_pass',
};

export const DOCUMENT_TYPE_LABELS = {
  [DOCUMENT_TYPES.STUDENT_ID]: 'Student ID Card',
  [DOCUMENT_TYPES.BILL]: 'Bill / Invoice',
  [DOCUMENT_TYPES.CERTIFICATE]: 'Certificate',
  [DOCUMENT_TYPES.ACCESS_PASS]: 'Access Pass',
};

// Field definitions for each document type
export const DOCUMENT_FIELDS = {
  [DOCUMENT_TYPES.STUDENT_ID]: [
    { name: 'studentName', label: 'Student Name', type: 'text', required: true },
    { name: 'studentId', label: 'Student ID Number', type: 'text', required: true },
    { name: 'course', label: 'Course / Program', type: 'text', required: true },
    { name: 'department', label: 'Department', type: 'text', required: true },
    { name: 'institution', label: 'Institution Name', type: 'text', required: true },
    { name: 'dateOfBirth', label: 'Date of Birth', type: 'date', required: true },
    { name: 'validFrom', label: 'Valid From', type: 'date', required: true },
    { name: 'validUntil', label: 'Valid Until', type: 'date', required: true },
    { name: 'bloodGroup', label: 'Blood Group', type: 'select', options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], required: false },
    { name: 'address', label: 'Address', type: 'textarea', required: false },
    { name: 'phone', label: 'Phone Number', type: 'tel', required: false },
    { name: 'email', label: 'Email', type: 'email', required: false },
    { name: 'emergencyContact', label: 'Emergency Contact', type: 'tel', required: false },
    { name: 'photo', label: 'Student Photo', type: 'image', required: false },
  ],
  [DOCUMENT_TYPES.BILL]: [
    { name: 'billNumber', label: 'Bill/Invoice Number', type: 'text', required: true },
    { name: 'billDate', label: 'Bill Date', type: 'date', required: true },
    { name: 'dueDate', label: 'Due Date', type: 'date', required: true },
    { name: 'companyName', label: 'Company/Business Name', type: 'text', required: true },
    { name: 'companyAddress', label: 'Company Address', type: 'textarea', required: true },
    { name: 'companyPhone', label: 'Company Phone', type: 'tel', required: false },
    { name: 'companyEmail', label: 'Company Email', type: 'email', required: false },
    { name: 'customerName', label: 'Customer Name', type: 'text', required: true },
    { name: 'customerAddress', label: 'Customer Address', type: 'textarea', required: false },
    { name: 'customerEmail', label: 'Customer Email', type: 'email', required: false },
    { name: 'items', label: 'Line Items', type: 'items', required: true },
    { name: 'subtotal', label: 'Subtotal', type: 'currency', required: true, auto: true },
    { name: 'taxRate', label: 'Tax Rate (%)', type: 'number', required: false },
    { name: 'taxAmount', label: 'Tax Amount', type: 'currency', required: false, auto: true },
    { name: 'discount', label: 'Discount', type: 'currency', required: false },
    { name: 'totalAmount', label: 'Total Amount', type: 'currency', required: true, auto: true },
    { name: 'paymentTerms', label: 'Payment Terms', type: 'text', required: false },
    { name: 'notes', label: 'Notes', type: 'textarea', required: false },
  ],
  [DOCUMENT_TYPES.CERTIFICATE]: [
    { name: 'recipientName', label: 'Recipient Name', type: 'text', required: true },
    { name: 'certificateTitle', label: 'Certificate Title', type: 'text', required: true },
    { name: 'description', label: 'Description/Achievement', type: 'textarea', required: true },
    { name: 'issuingOrganization', label: 'Issuing Organization', type: 'text', required: true },
    { name: 'issueDate', label: 'Issue Date', type: 'date', required: true },
    { name: 'expiryDate', label: 'Expiry Date (if applicable)', type: 'date', required: false },
    { name: 'courseHours', label: 'Course Hours (if applicable)', type: 'number', required: false },
    { name: 'grade', label: 'Grade/Score', type: 'text', required: false },
    { name: 'signatoryName', label: 'Signatory Name', type: 'text', required: true },
    { name: 'signatoryTitle', label: 'Signatory Title', type: 'text', required: true },
    { name: 'signature', label: 'Signature Image', type: 'image', required: false },
    { name: 'organizationLogo', label: 'Organization Logo', type: 'image', required: false },
    { name: 'additionalInfo', label: 'Additional Information', type: 'textarea', required: false },
  ],
  [DOCUMENT_TYPES.ACCESS_PASS]: [
    { name: 'holderName', label: 'Pass Holder Name', type: 'text', required: true },
    { name: 'passId', label: 'Pass ID', type: 'text', required: true },
    { name: 'passType', label: 'Pass Type', type: 'select', options: ['Employee', 'Visitor', 'Contractor', 'VIP', 'Temporary', 'Student'], required: true },
    { name: 'organization', label: 'Organization', type: 'text', required: true },
    { name: 'department', label: 'Department/Area', type: 'text', required: false },
    { name: 'designation', label: 'Designation/Role', type: 'text', required: false },
    { name: 'validFrom', label: 'Valid From', type: 'date', required: true },
    { name: 'validUntil', label: 'Valid Until', type: 'date', required: true },
    { name: 'accessLevel', label: 'Access Level', type: 'select', options: ['Level 1 - Public Areas', 'Level 2 - General', 'Level 3 - Restricted', 'Level 4 - High Security', 'Level 5 - All Access'], required: true },
    { name: 'accessZones', label: 'Authorized Zones', type: 'text', required: false },
    { name: 'photo', label: 'Photo', type: 'image', required: false },
    { name: 'emergencyContact', label: 'Emergency Contact', type: 'tel', required: false },
    { name: 'bloodGroup', label: 'Blood Group', type: 'select', options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], required: false },
  ],
};

// Template designs for Student ID (5 curated templates)
export const STUDENT_ID_TEMPLATES = [
  {
    id: 'sid-1',
    name: 'Modern Blue',
    preview: '/templates/student-id/modern-blue.png',
    colors: { primary: '#1e40af', secondary: '#3b82f6', accent: '#60a5fa', text: '#ffffff' },
    layout: 'horizontal',
    style: 'modern',
  },
  {
    id: 'sid-2',
    name: 'Classic University',
    preview: '/templates/student-id/classic-university.png',
    colors: { primary: '#7c2d12', secondary: '#c2410c', accent: '#fb923c', text: '#ffffff' },
    layout: 'vertical',
    style: 'classic',
  },
  {
    id: 'sid-3',
    name: 'Minimalist White',
    preview: '/templates/student-id/minimalist-white.png',
    colors: { primary: '#f8fafc', secondary: '#e2e8f0', accent: '#1e293b', text: '#1e293b' },
    layout: 'horizontal',
    style: 'minimal',
  },
  {
    id: 'sid-4',
    name: 'Elegant Gold',
    preview: '/templates/student-id/elegant-gold.png',
    colors: { primary: '#1c1917', secondary: '#44403c', accent: '#fbbf24', text: '#fbbf24' },
    layout: 'horizontal',
    style: 'elegant',
  },
  {
    id: 'sid-5',
    name: 'Professional Dark',
    preview: '/templates/student-id/professional-dark.png',
    colors: { primary: '#18181b', secondary: '#3f3f46', accent: '#a1a1aa', text: '#ffffff' },
    layout: 'horizontal',
    style: 'dark',
  },
];

// Template designs for Bills/Invoices (5 curated templates)
export const BILL_TEMPLATES = [
  {
    id: 'bill-1',
    name: 'Professional Blue',
    preview: '/templates/bill/professional-blue.png',
    colors: { primary: '#1e40af', secondary: '#3b82f6', accent: '#dbeafe', text: '#1e293b' },
    layout: 'standard',
    style: 'professional',
  },
  {
    id: 'bill-2',
    name: 'Minimalist Clean',
    preview: '/templates/bill/minimalist-clean.png',
    colors: { primary: '#f8fafc', secondary: '#e2e8f0', accent: '#1e293b', text: '#1e293b' },
    layout: 'minimal',
    style: 'clean',
  },
  {
    id: 'bill-3',
    name: 'Corporate Green',
    preview: '/templates/bill/corporate-green.png',
    colors: { primary: '#14532d', secondary: '#16a34a', accent: '#dcfce7', text: '#1e293b' },
    layout: 'standard',
    style: 'corporate',
  },
  {
    id: 'bill-4',
    name: 'Elegant Dark',
    preview: '/templates/bill/elegant-dark.png',
    colors: { primary: '#18181b', secondary: '#27272a', accent: '#fbbf24', text: '#f4f4f5' },
    layout: 'elegant',
    style: 'dark',
  },
  {
    id: 'bill-5',
    name: 'Tech Modern',
    preview: '/templates/bill/tech-modern.png',
    colors: { primary: '#7c3aed', secondary: '#8b5cf6', accent: '#ede9fe', text: '#1e293b' },
    layout: 'modern',
    style: 'tech',
  },
];

// Template designs for Certificates (5 curated templates)
export const CERTIFICATE_TEMPLATES = [
  {
    id: 'cert-1',
    name: 'Classic Achievement',
    preview: '/templates/certificate/classic-achievement.png',
    colors: { primary: '#1e3a5f', secondary: '#c9a227', accent: '#fef3c7', text: '#1e293b' },
    layout: 'landscape',
    style: 'classic',
    border: 'ornate',
  },
  {
    id: 'cert-2',
    name: 'Modern Excellence',
    preview: '/templates/certificate/modern-excellence.png',
    colors: { primary: '#0f172a', secondary: '#3b82f6', accent: '#dbeafe', text: '#1e293b' },
    layout: 'landscape',
    style: 'modern',
    border: 'geometric',
  },
  {
    id: 'cert-3',
    name: 'Gold Prestige',
    preview: '/templates/certificate/gold-prestige.png',
    colors: { primary: '#1c1917', secondary: '#fbbf24', accent: '#fef9c3', text: '#1e293b' },
    layout: 'landscape',
    style: 'elegant',
    border: 'gold',
  },
  {
    id: 'cert-4',
    name: 'Academic Honors',
    preview: '/templates/certificate/academic-honors.png',
    colors: { primary: '#7c2d12', secondary: '#c2410c', accent: '#fff7ed', text: '#1e293b' },
    layout: 'portrait',
    style: 'academic',
    border: 'traditional',
  },
  {
    id: 'cert-5',
    name: 'Corporate Training',
    preview: '/templates/certificate/corporate-training.png',
    colors: { primary: '#1e40af', secondary: '#60a5fa', accent: '#eff6ff', text: '#1e293b' },
    layout: 'landscape',
    style: 'corporate',
    border: 'simple',
  },
];

// Template designs for Access Passes (5 curated templates)
export const ACCESS_PASS_TEMPLATES = [
  {
    id: 'pass-1',
    name: 'Corporate Badge',
    preview: '/templates/access-pass/corporate-badge.png',
    colors: { primary: '#1e40af', secondary: '#3b82f6', accent: '#ffffff', text: '#ffffff' },
    layout: 'vertical',
    style: 'corporate',
    badge: 'rounded',
  },
  {
    id: 'pass-2',
    name: 'Security ID',
    preview: '/templates/access-pass/security-id.png',
    colors: { primary: '#1f2937', secondary: '#4b5563', accent: '#ef4444', text: '#ffffff' },
    layout: 'vertical',
    style: 'security',
    badge: 'square',
  },
  {
    id: 'pass-3',
    name: 'Event Pass',
    preview: '/templates/access-pass/event-pass.png',
    colors: { primary: '#7c3aed', secondary: '#a855f7', accent: '#fbbf24', text: '#ffffff' },
    layout: 'vertical',
    style: 'event',
    badge: 'modern',
  },
  {
    id: 'pass-4',
    name: 'VIP Access',
    preview: '/templates/access-pass/vip-access.png',
    colors: { primary: '#1c1917', secondary: '#fbbf24', accent: '#fef3c7', text: '#fbbf24' },
    layout: 'vertical',
    style: 'vip',
    badge: 'premium',
  },
  {
    id: 'pass-5',
    name: 'Visitor Badge',
    preview: '/templates/access-pass/visitor-badge.png',
    colors: { primary: '#059669', secondary: '#10b981', accent: '#ecfdf5', text: '#ffffff' },
    layout: 'horizontal',
    style: 'visitor',
    badge: 'simple',
  },
];

// Get templates by document type
export const getTemplatesByType = (type) => {
  switch (type) {
    case DOCUMENT_TYPES.STUDENT_ID:
      return STUDENT_ID_TEMPLATES;
    case DOCUMENT_TYPES.BILL:
      return BILL_TEMPLATES;
    case DOCUMENT_TYPES.CERTIFICATE:
      return CERTIFICATE_TEMPLATES;
    case DOCUMENT_TYPES.ACCESS_PASS:
      return ACCESS_PASS_TEMPLATES;
    default:
      return [];
  }
};

// Get fields by document type
export const getFieldsByType = (type) => {
  return DOCUMENT_FIELDS[type] || [];
};

// CSV Template headers for bulk issuance
export const CSV_HEADERS = {
  [DOCUMENT_TYPES.STUDENT_ID]: [
    'studentName', 'studentId', 'course', 'department', 'institution',
    'dateOfBirth', 'validFrom', 'validUntil', 'bloodGroup', 'address',
    'phone', 'email', 'emergencyContact'
  ],
  [DOCUMENT_TYPES.BILL]: [
    'billNumber', 'billDate', 'dueDate', 'companyName', 'companyAddress',
    'customerName', 'customerAddress', 'customerEmail', 'itemDescription',
    'itemQuantity', 'itemPrice', 'subtotal', 'taxRate', 'taxAmount',
    'discount', 'totalAmount', 'paymentTerms', 'notes'
  ],
  [DOCUMENT_TYPES.CERTIFICATE]: [
    'recipientName', 'certificateTitle', 'description', 'issuingOrganization',
    'issueDate', 'expiryDate', 'courseHours', 'grade', 'signatoryName',
    'signatoryTitle', 'additionalInfo'
  ],
  [DOCUMENT_TYPES.ACCESS_PASS]: [
    'holderName', 'passId', 'passType', 'organization', 'department',
    'designation', 'validFrom', 'validUntil', 'accessLevel', 'accessZones',
    'emergencyContact', 'bloodGroup'
  ],
};

// Default sample data for each document type
export const DEFAULT_FORM_DATA = {
  [DOCUMENT_TYPES.STUDENT_ID]: {
    studentName: 'John Doe',
    studentId: 'STU-2024-001',
    course: 'Bachelor of Computer Science',
    department: 'Computer Science & Engineering',
    institution: 'Tech University',
    dateOfBirth: '2002-05-15',
    validFrom: new Date().toISOString().split('T')[0],
    validUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    bloodGroup: 'O+',
    address: '123 Campus Drive, University Town',
    phone: '+1 234-567-8900',
    email: 'john.doe@techuniversity.edu',
    emergencyContact: '+1 234-567-8901',
  },
  [DOCUMENT_TYPES.BILL]: {
    billNumber: 'INV-2024-0001',
    billDate: new Date().toISOString().split('T')[0],
    dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    companyName: 'TechCorp Solutions',
    companyAddress: '456 Business Avenue, Suite 100, New York, NY 10001',
    companyPhone: '+1 800-555-0123',
    companyEmail: 'billing@techcorp.com',
    customerName: 'Jane Smith',
    customerAddress: '789 Client Street, Los Angeles, CA 90001',
    customerEmail: 'jane.smith@email.com',
    taxRate: '10',
    discount: '0',
    paymentTerms: 'Net 30 - Payment due within 30 days',
    notes: 'Thank you for your business!',
  },
  [DOCUMENT_TYPES.CERTIFICATE]: {
    recipientName: 'Michael Johnson',
    certificateTitle: 'Certificate of Achievement',
    description: 'For outstanding performance and successful completion of the Advanced Web Development Program',
    issuingOrganization: 'Digital Skills Academy',
    issueDate: new Date().toISOString().split('T')[0],
    expiryDate: '',
    courseHours: '120',
    grade: 'A+',
    signatoryName: 'Dr. Sarah Williams',
    signatoryTitle: 'Director of Education',
    additionalInfo: 'This certificate validates the holder has demonstrated proficiency in modern web technologies.',
  },
  [DOCUMENT_TYPES.ACCESS_PASS]: {
    holderName: 'Robert Anderson',
    passId: 'EMP-2024-0042',
    passType: 'Employee',
    organization: 'Global Tech Industries',
    department: 'Engineering',
    designation: 'Senior Software Engineer',
    validFrom: new Date().toISOString().split('T')[0],
    validUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    accessLevel: 'Level 3 - Restricted',
    accessZones: 'Building A, B, Lab 1, Lab 2, Server Room',
    emergencyContact: '+1 555-123-4567',
    bloodGroup: 'A+',
  },
};

// Get default form data by document type
export const getDefaultFormData = (type) => {
  return DEFAULT_FORM_DATA[type] || {};
};

export default {
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_FIELDS,
  STUDENT_ID_TEMPLATES,
  BILL_TEMPLATES,
  CERTIFICATE_TEMPLATES,
  ACCESS_PASS_TEMPLATES,
  getTemplatesByType,
  getFieldsByType,
  CSV_HEADERS,
  DEFAULT_FORM_DATA,
  getDefaultFormData,
};
