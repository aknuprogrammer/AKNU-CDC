import React, { useEffect, useState } from 'react';
import {
  Table,
  Card,
  Button,
  Space,
  Tag,
  Modal,
  Select,
  Row,
  Col,
  Drawer,
  Typography,
  Divider,
  Alert,
  message,
  Upload,
  Tooltip,
  Popconfirm,
} from 'antd';
import {
  CheckCircleOutlined,
  SafetyCertificateOutlined,
  EyeOutlined,
  QrcodeOutlined,
  UploadOutlined,
  DownloadOutlined,
  DeleteOutlined,
  FilePdfOutlined,
} from '@ant-design/icons';
import { api } from '../../api/client';
import { Proceeding, College } from '../../api/types';
import { useAuth } from '../../context/AuthContext';

const { Title, Text, Paragraph } = Typography;
           
const ACADEMIC_YEAR_OPTIONS = Array.from({ length: 20 }, (_, i) => {
  const startYear = 2015 + i;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  const label = `${startYear}-${endYearShort}`;
  return { label, value: label };
}).reverse();

export const ProceedingsWorkflowPage: React.FC = () => {
  const { user } = useAuth();
  const [proceedings, setProceedings] = useState<Proceeding[]>([]);
  const [colleges, setColleges] = useState<College[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);

  const [viewDrawer, setViewDrawer] = useState(false);
  const [selectedProc, setSelectedProc] = useState<any | null>(null);

  // Bulk Upload Proceeding PDFs State
  const [bulkPdfModalOpen, setBulkPdfModalOpen] = useState(false);
  const [bulkPdfItems, setBulkPdfItems] = useState<any[]>([]);
  const [bulkPdfParsing, setBulkPdfParsing] = useState(false);
  const [bulkPdfConfirming, setBulkPdfConfirming] = useState(false);
  const [bulkAcademicYear, setBulkAcademicYear] = useState<string>('2026-27');

  // Option 3: Upload Official Proceeding PDF (Auto-fetch courses, streams & intakes)
  const [pdfUploadModalOpen, setPdfUploadModalOpen] = useState(false);
  const [pdfTargetCollegeId, setPdfTargetCollegeId] = useState<string>('');
  const [pdfAcademicYear, setPdfAcademicYear] = useState<string>('2026-27');
  const [pdfSelectedFile, setPdfSelectedFile] = useState<File | null>(null);
  const [pdfParsedResult, setPdfParsedResult] = useState<any | null>(null);
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfConfirming, setPdfConfirming] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        api.proceedings.list(),
        api.colleges.list(),
      ]);
      setProceedings(pRes.data);
      setColleges(cRes.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSuperintendentCheck = async (id: string) => {
    try {
      await api.proceedings.check(id);
      message.success('Proceeding verified and recommended by Superintendent!');
      loadData();
    } catch (err) {
      message.error('Action failed');
    }
  };

  const handleDeanSign = async (id: string) => {
    try {
      await api.proceedings.sign(id);
      message.success('Digitally signed (DSC) and issued to college portal with SMS alert!');
      loadData();
    } catch (err) {
      message.error('Signing failed');
    }
  };

  const handleBulkSign = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('Please select at least one proceeding to sign.');
      return;
    }
    try {
      await api.proceedings.bulkApprove(selectedRowKeys as string[]);
      message.success(`Successfully batch-signed (DSC) and issued ${selectedRowKeys.length} proceedings!`);
      setSelectedRowKeys([]);
      loadData();
    } catch (err) {
      message.error('Bulk signing failed');
    }
  };

  const handleDeleteProceeding = async (id: string) => {
    try {
      await api.proceedings.delete(id);
      message.success('Proceeding order deleted successfully!');
      loadData();
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Failed to delete proceeding order');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('Please select at least one proceeding to delete.');
      return;
    }
    try {
      await api.proceedings.bulkDelete(selectedRowKeys as string[]);
      message.success(`Successfully deleted ${selectedRowKeys.length} proceedings!`);
      setSelectedRowKeys([]);
      loadData();
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Failed to delete proceedings');
    }
  };

  // Bulk PDF Upload & Auto-Parse Handler
  const handleBulkPdfBatchUpload = async (files: File[]) => {
    const pdfFiles = files.filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
    );
    if (pdfFiles.length === 0) {
      message.error('Please select valid PDF (.pdf) proceeding files.');
      return;
    }

    setBulkPdfParsing(true);
    try {
      const formData = new FormData();
      pdfFiles.forEach((f) => formData.append('files', f));
      formData.append('academicYear', bulkAcademicYear);

      const res = await api.proceedings.bulkUploadPdfs(formData);
      const newItems = (res.data.items || []).map((item: any) => ({
        ...item,
        selectedCollegeId: item.college?.id || undefined,
      }));
      setBulkPdfItems((prev) => [...prev, ...newItems]);
      message.success(
        `Parsed ${res.data.totalUploaded} Proceeding PDF(s): ${res.data.matchedCount} auto-matched to colleges.`,
      );
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Failed to parse bulk proceeding PDFs');
    } finally {
      setBulkPdfParsing(false);
    }
  };

  const handleUpdateBulkItemCollege = (tempKey: string, collegeId: string) => {
    const matchedCol = colleges.find((c) => c.id === collegeId);
    setBulkPdfItems((prev) =>
      prev.map((item) =>
        item.tempKey === tempKey
          ? {
              ...item,
              selectedCollegeId: collegeId,
              matched: !!matchedCol,
              college: matchedCol
                ? { id: matchedCol.id, code: matchedCol.code, name: matchedCol.name, district: matchedCol.district }
                : null,
            }
          : item,
      ),
    );
  };

  const handleConfirmBulkPdfProceedings = async () => {
    const readyItems = bulkPdfItems.filter((item) => item.selectedCollegeId);
    if (readyItems.length === 0) {
      message.error('Please ensure at least one PDF is matched to a target college.');
      return;
    }

    setBulkPdfConfirming(true);
    try {
      const payloadItems = readyItems.map((item) => {
        const extractedItems = item.parsedData?.items || item.parsedData?.courses || [];
        return {
          collegeId: item.selectedCollegeId,
          proceedingNumber: item.parsedData?.proceedingNumber,
          academicYear: item.parsedData?.academicYear || bulkAcademicYear,
          stream: item.parsedData?.stream || 'UG',
          conditions: item.parsedData?.conditions,
          items: extractedItems,
          pdfUrl: item.fileMeta?.relativeUrl,
          originalFileName: item.fileMeta?.originalFileName,
          fileSizeBytes: item.fileMeta?.fileSizeBytes,
        };
      });

      const res = await api.proceedings.bulkConfirmUpload(payloadItems);
      message.success(
        `Successfully issued ${res.data.proceedingsCreated} Proceeding PDF(s) to College Principal portals & synced sanctioned courses!`,
      );
      if (res.data.errorsCount > 0) {
        message.warning(`${res.data.errorsCount} proceeding(s) had errors.`);
      }
      setBulkPdfModalOpen(false);
      setBulkPdfItems([]);
      loadData();
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Bulk PDF confirmation failed');
    } finally {
      setBulkPdfConfirming(false);
    }
  };

  const handlePdfFileSelect = async (file: File) => {
    if (!pdfTargetCollegeId) {
      message.error('Please select a college first before uploading its proceeding PDF.');
      return false;
    }
    setPdfSelectedFile(file);
    setPdfParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('collegeId', pdfTargetCollegeId);
      formData.append('academicYear', pdfAcademicYear);

      const res = await api.proceedings.uploadPdf(formData);
      setPdfParsedResult(res.data);
      const itemsCount = res.data.parsedData.items?.length || res.data.parsedData.courses?.length || 0;
      message.success(`Parsed ${itemsCount} single-major programmes from official PDF!`);
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Failed to extract text from PDF');
    } finally {
      setPdfParsing(false);
    }
    return false;
  };

  const handleConfirmPdfProceeding = async () => {
    if (!pdfParsedResult || !pdfTargetCollegeId) return;
    setPdfConfirming(true);
    try {
      const extractedItems = pdfParsedResult.parsedData.items || pdfParsedResult.parsedData.courses || [];
      const payload = {
        collegeId: pdfTargetCollegeId,
        proceedingNumber: pdfParsedResult.parsedData.proceedingNumber,
        academicYear: pdfParsedResult.parsedData.academicYear || pdfAcademicYear,
        courseGroupId: 'UG',
        subject: pdfParsedResult.parsedData.subject || `Provisional Affiliation accorded for academic year ${pdfParsedResult.parsedData.academicYear || '2026-27'} to ${pdfParsedResult.college?.name}`,
        bodyTemplate: pdfParsedResult.parsedData.orderBody || `In exercise of the powers conferred under the Act of this University, conditional affiliation is hereby granted for academic year ${pdfParsedResult.parsedData.academicYear || '2026-27'}.`,
        conditions: pdfParsedResult.parsedData.conditions,
        items: extractedItems,
        pdfUrl: pdfParsedResult.fileMeta?.relativeUrl,
        originalFileName: pdfParsedResult.fileMeta?.originalFileName,
        fileSizeBytes: pdfParsedResult.fileMeta?.fileSizeBytes,
      };

      await api.proceedings.confirmUpload(payload);
      message.success(
        `Official Proceeding issued to Principal portal & ${extractedItems.length} Single Major courses auto-synced!`,
      );
      setPdfUploadModalOpen(false);
      setPdfTargetCollegeId('');
      setPdfSelectedFile(null);
      setPdfParsedResult(null);
      loadData();
    } catch (err: any) {
      message.error(err.response?.data?.message || 'Failed to confirm proceeding upload');
    } finally {
      setPdfConfirming(false);
    }
  };

  const handleDownloadPdf = async (proceedingId: string, customFileName?: string) => {
    message.loading({ content: 'Downloading Official Proceeding PDF...', key: 'dl-proc' });
    try {
      await api.proceedings.downloadPdf(proceedingId, customFileName);
      message.success({ content: 'Official Proceeding PDF downloaded successfully!', key: 'dl-proc' });
    } catch (err) {
      console.error(err);
      message.error({ content: 'Failed to download proceeding PDF', key: 'dl-proc' });
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <Title level={3} style={{ margin: 0, color: '#002147' }}>
            Proceedings & Affiliation Orders Register
          </Title>
          <Text type="secondary">
            Section Draft → Superintendent Verification → Dean/Registrar Bulk DSC e-Signing → Digital Issuance & Intake Sync
          </Text>
        </div>
        <Space wrap size="small">
          <Button
            icon={<FilePdfOutlined style={{ color: '#cf1322' }} />}
            onClick={() => {
              setPdfParsedResult(null);
              setPdfSelectedFile(null);
              setPdfTargetCollegeId('');
              setPdfUploadModalOpen(true);
            }}
            style={{ borderColor: '#ffa39e', color: '#cf1322' }}
          >
            Upload Proceeding PDF
          </Button>
          <Button
            icon={<UploadOutlined style={{ color: '#096dd9' }} />}
            onClick={() => {
              setBulkPdfItems([]);
              setBulkPdfModalOpen(true);
            }}
            style={{ borderColor: '#91d5ff', color: '#096dd9' }}
          >
            Bulk Upload Proceeding PDFs
          </Button>
          <Button
            type="primary"
            icon={<SafetyCertificateOutlined />}
            onClick={handleBulkSign}
            disabled={selectedRowKeys.length === 0}
            style={{ background: '#52c41a', border: 'none' }}
          >
            Bulk DSC Sign & Issue ({selectedRowKeys.length})
          </Button>
          {selectedRowKeys.length > 0 && (
            <Popconfirm
              title="Bulk Delete Proceedings"
              description={`Are you sure you want to delete ${selectedRowKeys.length} selected proceeding orders?`}
              onConfirm={handleBulkDelete}
              okText="Yes, Delete All"
              cancelText="Cancel"
              okButtonProps={{ danger: true }}
            >
              <Button
                danger
                icon={<DeleteOutlined />}
              >
                Delete Selected ({selectedRowKeys.length})
              </Button>
            </Popconfirm>
          )}
        </Space>
      </div>

      <Card style={{ borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
        <Table
          rowSelection={{
            selectedRowKeys,
            onChange: setSelectedRowKeys,
          }}
          dataSource={proceedings}
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 8 }}
          columns={[
            {
              title: 'Proceeding No',
              dataIndex: 'proceedingNumber',
              key: 'proceedingNumber',
              render: (val, r) => (
                <Space direction="vertical" size={2}>
                  <Text strong>{val}</Text>
                  {r.pdfUrl ? (
                    <Tag color="red" icon={<FilePdfOutlined />}>
                      Official PDF
                    </Tag>
                  ) : null}
                </Space>
              ),
            },
            {
              title: 'College',
              key: 'college',
              render: (_, r) => (
                <div>
                  <Text strong>{r.collegeName}</Text>
                  <div style={{ fontSize: '11px', color: '#888' }}>Code: {r.collegeCode}</div>
                </div>
              ),
            },
            {
              title: 'Type & Section',
              key: 'type',
              render: (_, r) => (
                <Space direction="vertical" size={2}>
                  <Tag color="cyan">{r.templateType}</Tag>
                  <Tag color="blue">{r.courseGroupId}</Tag>
                </Space>
              ),
            },
            {
              title: 'Workflow Status',
              dataIndex: 'status',
              key: 'status',
              render: (status) => {
                const color =
                  status === 'ISSUED' || status === 'ACKNOWLEDGED'
                    ? 'green'
                    : status === 'SUPERINTENDENT_CHECKED'
                    ? 'gold'
                    : status === 'APPROVED'
                    ? 'cyan'
                    : 'default';
                return <Tag color={color} style={{ fontWeight: 600 }}>{status}</Tag>;
              },
            },
            {
              title: 'DSC / e-Sign',
              key: 'dsc',
              render: (_, r) =>
                r.dscSignatureHash ? (
                  <Tag color="green" icon={<SafetyCertificateOutlined />}>
                    Signed
                  </Tag>
                ) : (
                  <Tag color="orange">Pending Sign</Tag>
                ),
            },
            {
              title: 'Workflow Actions',
              key: 'actions',
              render: (_, r) => (
                <Space size="small">
                  <Button
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={() => {
                      setSelectedProc(r);
                      setViewDrawer(true);
                    }}
                  >
                    View
                  </Button>

                  {r.pdfUrl && (
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() => handleDownloadPdf(r.id, r.originalFileName)}
                      style={{ borderColor: '#ff4d4f', color: '#cf1322' }}
                    >
                      PDF
                    </Button>
                  )}

                  {r.status === 'DRAFT' && (
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => handleSuperintendentCheck(r.id)}
                      style={{ background: '#faad14', borderColor: '#faad14' }}
                    >
                      Check
                    </Button>
                  )}

                  {r.status === 'SUPERINTENDENT_CHECKED' && (
                    <Button
                      size="small"
                      type="primary"
                      icon={<SafetyCertificateOutlined />}
                      onClick={() => handleDeanSign(r.id)}
                      style={{ background: '#52c41a', borderColor: '#52c41a' }}
                    >
                      Sign & Issue
                    </Button>
                  )}

                  <Popconfirm
                    title="Delete Proceeding Order"
                    description={`Delete proceeding ${r.proceedingNumber}? This action cannot be undone.`}
                    onConfirm={() => handleDeleteProceeding(r.id)}
                    okText="Yes, Delete"
                    cancelText="Cancel"
                    okButtonProps={{ danger: true }}
                  >
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                    >
                      Delete
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* View Proceeding Order Drawer */}
      <Drawer
        title={selectedProc?.proceedingNumber || 'Proceeding Order'}
        placement="right"
        width={680}
        onClose={() => setViewDrawer(false)}
        open={viewDrawer}
      >
        {selectedProc && (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <Alert
              message={`Status: ${selectedProc.status}`}
              description={
                selectedProc.dscSignatureHash
                  ? `Authenticated with Digital Signature Certificate (DSC): ${selectedProc.dscSignatureHash.slice(0, 32)}...`
                  : 'Pending final review and signature by Dean CDC.'
              }
              type={selectedProc.dscSignatureHash ? 'success' : 'info'}
              showIcon
            />

            {selectedProc.pdfUrl && (
              <Alert
                message="Official Signed Vice-Chancellor Proceeding Order Attached"
                description={`Uploaded Document: ${selectedProc.originalFileName || 'AKNU_Affiliation_Proceeding.pdf'}`}
                type="success"
                showIcon
                action={
                  <Button
                    type="primary"
                    danger
                    icon={<DownloadOutlined />}
                    onClick={() => handleDownloadPdf(selectedProc.id, selectedProc.originalFileName)}
                  >
                    Download PDF
                  </Button>
                }
              />
            )}

            <div>
              <Text type="secondary">Subject:</Text>
              <div style={{ fontWeight: 700, fontSize: '15px', color: '#002147' }}>
                {selectedProc.subject}
              </div>
            </div>

            <Card size="small" style={{ background: '#fafafa' }}>
              <Paragraph style={{ whiteSpace: 'pre-line', margin: 0, fontSize: '13px' }}>
                {selectedProc.bodyTemplate}
              </Paragraph>
            </Card>

            <Title level={5}>Sanctioned Intake Matrix (Binding Admission Cap):</Title>
            <Table
              size="small"
              pagination={false}
              dataSource={selectedProc.items || []}
              rowKey="courseName"
              columns={[
                { title: 'Course Name', dataIndex: 'courseName', key: 'courseName' },
                { title: 'Total Intake', dataIndex: 'sanctionedIntake', key: 'sanctionedIntake' },
                { title: 'Convenor (CQ)', dataIndex: 'convenorQuota', key: 'convenorQuota' },
                { title: 'Spot (SA)', dataIndex: 'spotAdmission', key: 'spotAdmission' },
                { title: 'Management (MQ)', dataIndex: 'managementQuota', key: 'managementQuota' },
              ]}
            />

            <div>
              <Text strong>Mandatory Conditions:</Text>
              <Paragraph style={{ whiteSpace: 'pre-line', fontSize: '12px', color: '#555' }}>
                {selectedProc.conditions}
              </Paragraph>
            </div>

            <Divider style={{ margin: '12px 0' }} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <Text type="secondary" style={{ fontSize: '11px', display: 'block' }}>
                  QR Verification Code:
                </Text>
                <code>{selectedProc.qrVerificationCode}</code>
              </div>
              <Button
                icon={<QrcodeOutlined />}
                onClick={() => window.open(`/verify-proceeding?code=${selectedProc.qrVerificationCode}`, '_blank')}
              >
                Public QR Page
              </Button>
            </div>
          </Space>
        )}
      </Drawer>

      {/* ==========================================
          MODAL: BULK UPLOAD PROCEEDING PDFs
          ========================================== */}
      <Modal
        title={
          <Space>
            <FilePdfOutlined style={{ color: '#cf1322', fontSize: '20px' }} />
            <span style={{ fontWeight: 700, color: '#002147' }}>
              Bulk Upload Official Proceeding PDFs
            </span>
          </Space>
        }
        open={bulkPdfModalOpen}
        onCancel={() => {
          setBulkPdfModalOpen(false);
          setBulkPdfItems([]);
        }}
        footer={null}
        width="95%"
        style={{ maxWidth: 1160 }}
      >
        <div style={{ marginBottom: 16 }}>
          <Alert
            type="info"
            showIcon
            message="Batch Proceeding PDF Upload, Auto-College Matching & Course Intake Sync"
            description="Select or drag multiple Vice-Chancellor Proceeding Order PDF files at once. The system parses single-major programmes and intakes from each PDF, auto-matches each PDF to its college (using college code/name in the filename or PDF text), and delivers the exact uploaded PDF to each College Principal portal."
            style={{ marginBottom: 14 }}
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 4, fontSize: '12px' }}>Academic Year:</div>
              <Select
                showSearch
                style={{ width: 150 }}
                value={bulkAcademicYear}
                onChange={setBulkAcademicYear}
                options={ACADEMIC_YEAR_OPTIONS}
                placeholder="Academic Year"
              />
            </div>
            <div style={{ maxWidth: '100%' }}>
              <div style={{ fontWeight: 600, marginBottom: 4, fontSize: '12px' }}>Select Proceeding PDFs (.pdf):</div>
              <Upload
                name="files"
                multiple={true}
                accept=".pdf,application/pdf"
                disabled={bulkPdfParsing}
                beforeUpload={(file, fileList) => {
                  if (file.uid === fileList[fileList.length - 1].uid) {
                    handleBulkPdfBatchUpload(fileList as unknown as File[]);
                  }
                  return false;
                }}
                showUploadList={false}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 10,
                    width: 'fit-content',
                    maxWidth: '100%',
                    height: 32,
                    padding: '0 8px 0 10px',
                    border: '1px solid #d9d9d9',
                    borderRadius: '6px',
                    background: '#fff',
                    cursor: bulkPdfParsing ? 'not-allowed' : 'pointer',
                  }}
                >
                  <FilePdfOutlined style={{ fontSize: 15, color: '#cf1322', flexShrink: 0 }} />
                  <Text style={{ fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }}>
                    {bulkPdfParsing
                      ? 'Parsing PDFs...'
                      : bulkPdfItems.length > 0
                        ? `${bulkPdfItems.length} PDF(s) loaded`
                        : 'No files chosen'}
                  </Text>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<UploadOutlined />}
                    loading={bulkPdfParsing}
                    style={{ borderColor: '#cf1322', color: '#cf1322', flexShrink: 0, height: 24, fontSize: '12px' }}
                  >
                    {bulkPdfItems.length > 0 ? 'Add PDFs' : 'Browse PDFs'}
                  </Button>
                </div>
              </Upload>
            </div>
          </div>
        </div>

        {/* Preview parsed bulk PDFs */}
        {bulkPdfItems.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text strong>
                Uploaded PDFs ({bulkPdfItems.length} files,{' '}
                <Text type="success">
                  {bulkPdfItems.filter((r) => !!r.selectedCollegeId).length} matched & ready
                </Text>
                )
              </Text>
              <Tag color="green">
                Total Sanctioned Seats:{' '}
                {bulkPdfItems.reduce(
                  (sum, r) => sum + (r.parsedData?.totalSanctionedIntake || 0),
                  0,
                )}
              </Tag>
            </div>
            <Table
              dataSource={bulkPdfItems}
              rowKey="tempKey"
              tableLayout="fixed"
              pagination={{ pageSize: 6, size: 'small' }}
              scroll={{ x: 1020 }}
              size="small"
              columns={[
                {
                  title: 'Status',
                  key: 'status',
                  width: 95,
                  render: (_, r) =>
                    r.selectedCollegeId ? (
                      <Tag color="success">READY</Tag>
                    ) : (
                      <Tag color="warning">SELECT</Tag>
                    ),
                },
                {
                  title: 'PDF File',
                  key: 'file',
                  width: 250,
                  render: (_, r) => (
                    <div style={{ wordBreak: 'break-word', whiteSpace: 'normal' }}>
                      <Text strong style={{ fontSize: '12px', display: 'inline-flex', alignItems: 'flex-start', gap: 5 }}>
                        <FilePdfOutlined style={{ color: '#cf1322', marginTop: 3, flexShrink: 0 }} />
                        <span>{r.fileMeta?.originalFileName}</span>
                      </Text>
                      <div style={{ fontSize: '11px', color: '#888', marginTop: 2 }}>
                        {((r.fileMeta?.fileSizeBytes || 0) / 1024).toFixed(1)} KB
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Target College',
                  key: 'college',
                  width: 290,
                  render: (_, r) => (
                    <Select
                      showSearch
                      size="small"
                      style={{ width: '100%' }}
                      popupMatchSelectWidth={false}
                      placeholder="Select target college..."
                      optionFilterProp="label"
                      value={r.selectedCollegeId}
                      onChange={(val) => handleUpdateBulkItemCollege(r.tempKey, val)}
                      options={colleges.map((c) => ({
                        value: c.id,
                        label: `[${c.code}] ${c.name}`,
                      }))}
                    />
                  ),
                },
                {
                  title: 'Proceeding No.',
                  key: 'procNo',
                  width: 195,
                  render: (_, r) => (
                    <div style={{ wordBreak: 'break-word', whiteSpace: 'normal' }}>
                      <code style={{ fontSize: '11px' }}>{r.parsedData?.proceedingNumber}</code>
                      <div>
                        <Tag color="blue" style={{ fontSize: '10px', marginTop: 2 }}>
                          {r.parsedData?.stream || 'UG'}
                        </Tag>
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Programmes & Intake',
                  key: 'courses',
                  width: 165,
                  render: (_, r) => {
                    const count = r.parsedData?.items?.length || 0;
                    const seats = r.parsedData?.totalSanctionedIntake || 0;
                    return (
                      <Tooltip
                        title={
                          count > 0
                            ? r.parsedData.items
                                .map((it: any) => `${it.courseName} (${it.sanctionedIntake})`)
                                .join(', ')
                            : 'No courses extracted'
                        }
                      >
                        <Space direction="vertical" size={2}>
                          <Tag color="geekblue" style={{ margin: 0 }}>{count} Programmes</Tag>
                          <Tag color="green" style={{ fontWeight: 700, margin: 0 }}>
                            {seats} Seats
                          </Tag>
                        </Space>
                      </Tooltip>
                    );
                  },
                },
                {
                  title: 'Action',
                  key: 'actions',
                  width: 65,
                  fixed: 'right',
                  align: 'center',
                  render: (_, record) => (
                    <Tooltip title="Remove PDF">
                      <Button
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => {
                          setBulkPdfItems((prev) =>
                            prev.filter((item) => item.tempKey !== record.tempKey),
                          );
                        }}
                      />
                    </Tooltip>
                  ),
                },
              ]}
            />
          </div>
        )}

        <div style={{ textAlign: 'right' }}>
          <Space>
            <Button
              onClick={() => {
                setBulkPdfModalOpen(false);
                setBulkPdfItems([]);
              }}
            >
              Cancel
            </Button>
            {bulkPdfItems.length > 0 && (
              <Button onClick={() => setBulkPdfItems([])}>Clear All</Button>
            )}
            <Button
              type="primary"
              icon={<SafetyCertificateOutlined />}
              loading={bulkPdfConfirming}
              disabled={!bulkPdfItems.some((r) => !!r.selectedCollegeId)}
              onClick={handleConfirmBulkPdfProceedings}
              style={{ background: '#52c41a', borderColor: '#52c41a', fontWeight: 700 }}
            >
              Confirm & Issue All Matched Proceedings (
              {bulkPdfItems.filter((r) => !!r.selectedCollegeId).length})
            </Button>
          </Space>
        </div>
      </Modal>

      {/* Upload Official Proceeding PDF Modal */}
      <Modal
        title={
          <Space>
            <FilePdfOutlined style={{ color: '#cf1322', fontSize: '20px' }} />
            <span>Upload Official Proceeding PDF (Vice-Chancellor Order)</span>
          </Space>
        }
        open={pdfUploadModalOpen}
        width={850}
        onCancel={() => {
          setPdfUploadModalOpen(false);
          setPdfParsedResult(null);
          setPdfSelectedFile(null);
          setPdfTargetCollegeId('');
        }}
        footer={null}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Alert
            message="Auto-Fetch College Courses, Streams & Sanctioned Intakes"
            description="Upload the official 3-page Vice-Chancellor Proceeding Order (.pdf). The extraction engine will automatically parse single-major programmes, sanctioned intakes, and regulatory conditions, then immediately make it accessible exclusively to the respective College Principal portal."
            type="info"
            showIcon
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 280px', minWidth: 220 }}>
              <div style={{ marginBottom: 4, fontWeight: 600, fontSize: '12px' }}>1. Target Affiliated College:</div>
              <Select
                showSearch
                style={{ width: '100%' }}
                placeholder="Search and select college by code or name..."
                optionFilterProp="label"
                value={pdfTargetCollegeId || undefined}
                onChange={(val) => setPdfTargetCollegeId(val)}
                options={colleges.map((c) => ({
                  value: c.id,
                  label: `[Code: ${c.code}] ${c.name} (${c.district})`,
                }))}
              />
            </div>
            <div>
              <div style={{ marginBottom: 4, fontWeight: 600, fontSize: '12px' }}>2. Academic Year:</div>
              <Select
                showSearch
                style={{ width: 140 }}
                value={pdfAcademicYear}
                onChange={setPdfAcademicYear}
                options={ACADEMIC_YEAR_OPTIONS}
              />
            </div>
            <div style={{ maxWidth: '100%' }}>
              <div style={{ marginBottom: 4, fontWeight: 600, fontSize: '12px' }}>3. Proceeding PDF (.pdf):</div>
              <Upload
                accept=".pdf,application/pdf"
                multiple={false}
                showUploadList={false}
                beforeUpload={handlePdfFileSelect}
                disabled={!pdfTargetCollegeId || pdfParsing}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    width: 'fit-content',
                    maxWidth: '100%',
                    height: 32,
                    padding: '0 8px 0 10px',
                    border: '1px solid #d9d9d9',
                    borderRadius: '6px',
                    background: pdfTargetCollegeId ? '#fff' : '#f5f5f5',
                    cursor: !pdfTargetCollegeId || pdfParsing ? 'not-allowed' : 'pointer',
                  }}
                >
                  <FilePdfOutlined style={{ color: pdfTargetCollegeId ? '#cf1322' : '#bfbfbf', fontSize: 15, flexShrink: 0 }} />
                  <Text style={{ fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 200 }}>
                    {pdfParsing ? 'Parsing...' : pdfSelectedFile ? pdfSelectedFile.name : 'No file chosen'}
                  </Text>
                  <Button
                    size="small"
                    disabled={!pdfTargetCollegeId}
                    loading={pdfParsing}
                    style={{ fontSize: '12px', flexShrink: 0, height: 24 }}
                  >
                    Browse
                  </Button>
                </div>
              </Upload>
            </div>
          </div>

          {pdfParsedResult && (
            <Card
              size="small"
              style={{ background: '#f6ffed', borderColor: '#b7eb8f', borderRadius: '8px' }}
              title={
                <Space>
                  <CheckCircleOutlined style={{ color: '#52c41a' }} />
                  <span style={{ fontWeight: 700 }}>
                    Extracted: {(pdfParsedResult.parsedData?.items || pdfParsedResult.parsedData?.courses)?.length || 0} Single-Major Programmes (Total Intake: {pdfParsedResult.parsedData?.totalSanctionedIntake || (pdfParsedResult.parsedData?.items || pdfParsedResult.parsedData?.courses)?.reduce((sum: number, c: any) => sum + (c.sanctionedIntake || 0), 0)} Seats)
                  </span>
                </Space>
              }
            >
              <div style={{ marginBottom: 12 }}>
                <div><Text strong>Proceeding No:</Text> <code>{pdfParsedResult.parsedData?.proceedingNumber}</code></div>
                <div><Text strong>Target College:</Text> {pdfParsedResult.college?.name} (Code: {pdfParsedResult.college?.code})</div>
                <div><Text strong>Subject:</Text> {pdfParsedResult.parsedData?.subject || `Provisional Affiliation Accorded for Academic Year ${pdfParsedResult.parsedData?.academicYear || '2026-27'} to ${pdfParsedResult.college?.name}`}</div>
              </div>

              <Table
                size="small"
                pagination={{ pageSize: 10 }}
                dataSource={pdfParsedResult.parsedData?.items || pdfParsedResult.parsedData?.courses || []}
                rowKey={(r: any, idx) => `${r?.courseName || idx}`}
                columns={[
                  { title: 'Single Major Programme', dataIndex: 'courseName', key: 'courseName', render: (t) => <Text strong>{t}</Text> },
                  { title: 'Medium', dataIndex: 'medium', key: 'medium', width: 90, render: (m) => <Tag>{m || 'English'}</Tag> },
                  { title: 'Intake (Sanctioned)', dataIndex: 'sanctionedIntake', key: 'sanctionedIntake', width: 140, render: (v) => <Tag color="blue" style={{ fontWeight: 700 }}>{v} Seats</Tag> },
                  { title: 'CQ (70%)', dataIndex: 'convenorQuota', key: 'convenorQuota', width: 90 },
                  { title: 'MQ (30%)', dataIndex: 'managementQuota', key: 'managementQuota', width: 90 },
                ]}
              />

              <div style={{ marginTop: 16, textAlign: 'right' }}>
                <Space>
                  <Button onClick={() => setPdfParsedResult(null)}>Re-upload</Button>
                  <Button
                    type="primary"
                    icon={<SafetyCertificateOutlined />}
                    loading={pdfConfirming}
                    onClick={handleConfirmPdfProceeding}
                    style={{ background: '#52c41a', borderColor: '#52c41a', fontWeight: 700 }}
                  >
                    Confirm & Issue to College Principal Portal
                  </Button>
                </Space>
              </div>
            </Card>
          )}
        </Space>
      </Modal>
    </div>
  );
};
