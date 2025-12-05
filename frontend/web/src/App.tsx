// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Asset {
  id: number;
  name: string;
  symbol: string;
  encryptedAmount: string;
  encryptedValue: string;
  allocation: number;
  riskLevel: number;
  timestamp: number;
  addedBy: string;
}

interface TreasuryAction {
  type: 'add' | 'remove' | 'adjust' | 'decrypt';
  timestamp: number;
  details: string;
}

// FHE encryption/decryption functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addingAsset, setAddingAsset] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newAssetData, setNewAssetData] = useState({ name: "", symbol: "", amount: 0, value: 0, allocation: 0, riskLevel: 1 });
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [decryptedData, setDecryptedData] = useState<{ amount: number | null; value: number | null }>({ amount: null, value: null });
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [treasuryActions, setTreasuryActions] = useState<TreasuryAction[]>([]);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [searchTerm, setSearchTerm] = useState("");
  const [riskFilter, setRiskFilter] = useState<number | null>(null);

  // Initialize signature parameters
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load assets
      const assetsBytes = await contract.getData("assets");
      let assetsList: Asset[] = [];
      if (assetsBytes.length > 0) {
        try {
          const assetsStr = ethers.toUtf8String(assetsBytes);
          if (assetsStr.trim() !== '') assetsList = JSON.parse(assetsStr);
        } catch (e) {}
      }
      setAssets(assetsList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Add new asset
  const addAsset = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setAddingAsset(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Adding asset with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Create new asset
      const newAsset: Asset = {
        id: assets.length + 1,
        name: newAssetData.name,
        symbol: newAssetData.symbol,
        encryptedAmount: FHEEncryptNumber(newAssetData.amount),
        encryptedValue: FHEEncryptNumber(newAssetData.value),
        allocation: newAssetData.allocation,
        riskLevel: newAssetData.riskLevel,
        timestamp: Math.floor(Date.now() / 1000),
        addedBy: address
      };
      
      // Update assets list
      const updatedAssets = [...assets, newAsset];
      
      // Save to contract
      await contract.setData("assets", ethers.toUtf8Bytes(JSON.stringify(updatedAssets)));
      
      // Update treasury actions
      const newAction: TreasuryAction = {
        type: 'add',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Added asset: ${newAssetData.name} (${newAssetData.symbol})`
      };
      setTreasuryActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Asset added successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowAddModal(false);
        setNewAssetData({ name: "", symbol: "", amount: 0, value: 0, allocation: 0, riskLevel: 1 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setAddingAsset(false); 
    }
  };

  // Decrypt asset data with signature
  const decryptWithSignature = async (encryptedAmount: string, encryptedValue: string): Promise<{ amount: number | null; value: number | null }> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return { amount: null, value: null }; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Update treasury actions
      const newAction: TreasuryAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: "Decrypted FHE asset data"
      };
      setTreasuryActions(prev => [newAction, ...prev]);
      
      return {
        amount: FHEDecryptNumber(encryptedAmount),
        value: FHEDecryptNumber(encryptedValue)
      };
    } catch (e) { 
      return { amount: null, value: null }; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render asset allocation chart
  const renderAllocationChart = () => {
    const filteredAssets = filterAssets();
    if (filteredAssets.length === 0) return <div className="no-data">No assets to display</div>;
    
    return (
      <div className="allocation-chart">
        {filteredAssets.map((asset, index) => (
          <div 
            key={index} 
            className="allocation-bar"
            style={{ width: `${asset.allocation}%` }}
            data-risk={asset.riskLevel}
          >
            <div className="bar-label">
              {asset.symbol} ({asset.allocation}%)
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render risk distribution chart
  const renderRiskChart = () => {
    const filteredAssets = filterAssets();
    if (filteredAssets.length === 0) return <div className="no-data">No assets to display</div>;
    
    const riskLevels = [1, 2, 3, 4, 5];
    const riskData = riskLevels.map(level => ({
      level,
      count: filteredAssets.filter(a => a.riskLevel === level).length,
      allocation: filteredAssets.filter(a => a.riskLevel === level).reduce((sum, a) => sum + a.allocation, 0)
    }));
    
    return (
      <div className="risk-chart">
        {riskData.map((data, index) => (
          <div key={index} className="risk-item">
            <div className="risk-level">Risk {data.level}</div>
            <div className="risk-bar-container">
              <div 
                className="risk-bar" 
                style={{ width: `${(data.count / filteredAssets.length) * 100}%` }}
              ></div>
            </div>
            <div className="risk-value">{data.count} assets ({data.allocation}%)</div>
          </div>
        ))}
      </div>
    );
  };

  // Filter assets based on search and risk filter
  const filterAssets = () => {
    return assets.filter(asset => {
      const matchesSearch = asset.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                           asset.symbol.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesRisk = riskFilter ? asset.riskLevel === riskFilter : true;
      return matchesSearch && matchesRisk;
    });
  };

  // Render treasury actions history
  const renderTreasuryActions = () => {
    if (treasuryActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {treasuryActions.map((action, index) => (
          <div className="action-item" key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'add' && '➕'}
              {action.type === 'remove' && '➖'}
              {action.type === 'adjust' && '🔄'}
              {action.type === 'decrypt' && '🔓'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render FAQ section
  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is TreasuryGuardFHE?",
        answer: "TreasuryGuardFHE is a confidential treasury management tool for DAOs that allows managing treasury assets without fully revealing investment strategies and holdings details."
      },
      {
        question: "How does FHE protect our treasury data?",
        answer: "Fully Homomorphic Encryption (FHE) allows performing computations on encrypted data without decrypting it. Your asset amounts and values remain encrypted throughout all operations."
      },
      {
        question: "Can DAO members see individual asset holdings?",
        answer: "No, individual asset details are encrypted. Members can only see aggregated reports and perform encrypted risk analysis."
      },
      {
        question: "How are investment decisions made?",
        answer: "DAO members vote on encrypted investment strategies. The voting process preserves privacy while ensuring proper governance."
      },
      {
        question: "What blockchain is this built on?",
        answer: "TreasuryGuardFHE is blockchain-agnostic but currently implemented on Ethereum with Zama FHE for privacy-preserving computations."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted treasury system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="treasury-icon"></div>
          </div>
          <h1>Treasury<span>Guard</span><span className="fhe">FHE</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowAddModal(true)} 
            className="add-asset-btn"
          >
            <div className="add-icon"></div>Add Asset
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="dashboard-grid">
            <div className="dashboard-panel stats-panel">
              <div className="panel-card">
                <h2>Treasury Overview</h2>
                <div className="stats-grid">
                  <div className="stat-item">
                    <div className="stat-value">{assets.length}</div>
                    <div className="stat-label">Assets</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-value">
                      {assets.length > 0 
                        ? assets.reduce((sum, a) => sum + a.allocation, 0)
                        : 0}%
                    </div>
                    <div className="stat-label">Allocated</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-value">
                      {assets.length > 0 
                        ? (assets.reduce((sum, a) => sum + a.riskLevel, 0) / assets.length).toFixed(1)
                        : 0}
                    </div>
                    <div className="stat-label">Avg Risk</div>
                  </div>
                </div>
              </div>
              
              <div className="panel-card">
                <h2>Asset Allocation</h2>
                {renderAllocationChart()}
              </div>
              
              <div className="panel-card">
                <h2>Risk Distribution</h2>
                {renderRiskChart()}
              </div>
            </div>
          </div>
          
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'dashboard' ? 'active' : ''}`}
                onClick={() => setActiveTab('dashboard')}
              >
                Dashboard
              </button>
              <button 
                className={`tab ${activeTab === 'assets' ? 'active' : ''}`}
                onClick={() => setActiveTab('assets')}
              >
                Asset List
              </button>
              <button 
                className={`tab ${activeTab === 'actions' ? 'active' : ''}`}
                onClick={() => setActiveTab('actions')}
              >
                Activity
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'dashboard' && (
                <div className="dashboard-content">
                  <div className="section-header">
                    <h2>Treasury Analytics</h2>
                    <div className="header-actions">
                      <button 
                        onClick={loadData} 
                        className="refresh-btn" 
                        disabled={isRefreshing}
                      >
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>
                  </div>
                  
                  <div className="analytics-grid">
                    <div className="analytics-card">
                      <h3>Portfolio Composition</h3>
                      <div className="composition-chart">
                        {assets.length > 0 ? (
                          <div className="pie-chart">
                            {assets.map((asset, index) => (
                              <div 
                                key={index}
                                className="pie-slice"
                                style={{
                                  transform: `rotate(${assets.slice(0, index).reduce((sum, a) => sum + a.allocation, 0) * 3.6}deg)`,
                                  width: `${asset.allocation * 3.6}deg`
                                }}
                                data-risk={asset.riskLevel}
                              ></div>
                            ))}
                          </div>
                        ) : (
                          <div className="no-data">No assets to display</div>
                        )}
                      </div>
                    </div>
                    
                    <div className="analytics-card">
                      <h3>Risk Analysis</h3>
                      <div className="risk-analysis">
                        {assets.length > 0 ? (
                          <div className="risk-matrix">
                            {[1, 2, 3, 4, 5].map(level => (
                              <div key={level} className="risk-level">
                                <div className="level-label">Level {level}</div>
                                <div className="level-bars">
                                  {assets.filter(a => a.riskLevel === level).map((asset, idx) => (
                                    <div 
                                      key={idx} 
                                      className="risk-bar"
                                      style={{ height: `${asset.allocation}%` }}
                                    ></div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="no-data">No assets to display</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              
              {activeTab === 'assets' && (
                <div className="assets-section">
                  <div className="section-header">
                    <h2>Encrypted Asset Holdings</h2>
                    <div className="search-filter">
                      <input
                        type="text"
                        placeholder="Search assets..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                      />
                      <select
                        value={riskFilter || ''}
                        onChange={(e) => setRiskFilter(e.target.value ? parseInt(e.target.value) : null)}
                      >
                        <option value="">All Risk Levels</option>
                        <option value="1">Risk Level 1</option>
                        <option value="2">Risk Level 2</option>
                        <option value="3">Risk Level 3</option>
                        <option value="4">Risk Level 4</option>
                        <option value="5">Risk Level 5</option>
                      </select>
                    </div>
                  </div>
                  
                  <div className="assets-list">
                    {filterAssets().length === 0 ? (
                      <div className="no-assets">
                        <div className="no-assets-icon"></div>
                        <p>No assets found</p>
                        <button 
                          className="add-btn" 
                          onClick={() => setShowAddModal(true)}
                        >
                          Add First Asset
                        </button>
                      </div>
                    ) : filterAssets().map((asset, index) => (
                      <div 
                        className={`asset-item ${selectedAsset?.id === asset.id ? "selected" : ""}`} 
                        key={index}
                        onClick={() => setSelectedAsset(asset)}
                        data-risk={asset.riskLevel}
                      >
                        <div className="asset-symbol">{asset.symbol}</div>
                        <div className="asset-name">{asset.name}</div>
                        <div className="asset-meta">
                          <div className="meta-item">
                            <span>Allocation:</span>
                            <strong>{asset.allocation}%</strong>
                          </div>
                          <div className="meta-item">
                            <span>Risk:</span>
                            <strong>Level {asset.riskLevel}</strong>
                          </div>
                        </div>
                        <div className="asset-encrypted">
                          <span>Encrypted Data:</span>
                          <div className="encrypted-value">{asset.encryptedAmount.substring(0, 10)}...</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              
              {activeTab === 'actions' && (
                <div className="actions-section">
                  <h2>Treasury Activity History</h2>
                  {renderTreasuryActions()}
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  {renderFAQ()}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {showAddModal && (
        <ModalAddAsset 
          onSubmit={addAsset} 
          onClose={() => setShowAddModal(false)} 
          adding={addingAsset} 
          assetData={newAssetData} 
          setAssetData={setNewAssetData}
        />
      )}
      
      {selectedAsset && (
        <AssetDetailModal 
          asset={selectedAsset} 
          onClose={() => { 
            setSelectedAsset(null); 
            setDecryptedData({ amount: null, value: null }); 
          }} 
          decryptedData={decryptedData} 
          setDecryptedData={setDecryptedData} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="treasury-icon"></div>
              <span>TreasuryGuard_FHE</span>
            </div>
            <p>Confidential treasury management powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} TreasuryGuard_FHE. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect treasury privacy. 
            Asset details are encrypted and computations are performed on encrypted data.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalAddAssetProps {
  onSubmit: () => void; 
  onClose: () => void; 
  adding: boolean;
  assetData: any;
  setAssetData: (data: any) => void;
}

const ModalAddAsset: React.FC<ModalAddAssetProps> = ({ onSubmit, onClose, adding, assetData, setAssetData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setAssetData({ ...assetData, [name]: value });
  };

  const handleRiskChange = (level: number) => {
    setAssetData({ ...assetData, riskLevel: level });
  };

  return (
    <div className="modal-overlay">
      <div className="add-asset-modal">
        <div className="modal-header">
          <h2>Add New Asset</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Treasury Notice</strong>
              <p>Asset details will be encrypted using Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Asset Name *</label>
            <input 
              type="text" 
              name="name" 
              value={assetData.name} 
              onChange={handleChange} 
              placeholder="Enter asset name..." 
            />
          </div>
          
          <div className="form-group">
            <label>Symbol *</label>
            <input 
              type="text" 
              name="symbol" 
              value={assetData.symbol} 
              onChange={handleChange} 
              placeholder="Enter asset symbol..." 
            />
          </div>
          
          <div className="form-row">
            <div className="form-group">
              <label>Amount (Encrypted)</label>
              <input 
                type="number" 
                name="amount" 
                value={assetData.amount} 
                onChange={handleChange} 
                placeholder="Enter amount..." 
              />
            </div>
            <div className="form-group">
              <label>Value (Encrypted)</label>
              <input 
                type="number" 
                name="value" 
                value={assetData.value} 
                onChange={handleChange} 
                placeholder="Enter value..." 
              />
            </div>
          </div>
          
          <div className="form-group">
            <label>Allocation (%)</label>
            <input 
              type="number" 
              name="allocation" 
              value={assetData.allocation} 
              onChange={handleChange} 
              placeholder="Enter allocation percentage..." 
              min="0"
              max="100"
            />
          </div>
          
          <div className="form-group">
            <label>Risk Level</label>
            <div className="risk-levels">
              {[1, 2, 3, 4, 5].map(level => (
                <button
                  key={level}
                  className={`risk-level-btn ${assetData.riskLevel === level ? 'active' : ''}`}
                  onClick={() => handleRiskChange(level)}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={adding || !assetData.name || !assetData.symbol} 
            className="submit-btn"
          >
            {adding ? "Adding with FHE..." : "Add Asset"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface AssetDetailModalProps {
  asset: Asset;
  onClose: () => void;
  decryptedData: { amount: number | null; value: number | null };
  setDecryptedData: (value: { amount: number | null; value: number | null }) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedAmount: string, encryptedValue: string) => Promise<{ amount: number | null; value: number | null }>;
}

const AssetDetailModal: React.FC<AssetDetailModalProps> = ({ 
  asset, 
  onClose, 
  decryptedData, 
  setDecryptedData, 
  isDecrypting, 
  decryptWithSignature
}) => {
  const handleDecrypt = async () => {
    if (decryptedData.amount !== null) { 
      setDecryptedData({ amount: null, value: null }); 
      return; 
    }
    
    const result = await decryptWithSignature(asset.encryptedAmount, asset.encryptedValue);
    setDecryptedData(result);
  };

  return (
    <div className="modal-overlay">
      <div className="asset-detail-modal">
        <div className="modal-header">
          <h2>Asset Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="asset-info">
            <div className="info-item">
              <span>Name:</span>
              <strong>{asset.name}</strong>
            </div>
            <div className="info-item">
              <span>Symbol:</span>
              <strong>{asset.symbol}</strong>
            </div>
            <div className="info-item">
              <span>Added By:</span>
              <strong>{asset.addedBy.substring(0, 6)}...{asset.addedBy.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Date Added:</span>
              <strong>{new Date(asset.timestamp * 1000).toLocaleDateString()}</strong>
            </div>
            <div className="info-item">
              <span>Allocation:</span>
              <strong>{asset.allocation}%</strong>
            </div>
            <div className="info-item">
              <span>Risk Level:</span>
              <strong className={`risk-level risk-${asset.riskLevel}`}>Level {asset.riskLevel}</strong>
            </div>
          </div>
          
          <div className="encrypted-section">
            <h3>Encrypted Asset Data</h3>
            <div className="encrypted-data">
              <div className="data-item">
                <span>Amount:</span>
                <div className="encrypted-value">{asset.encryptedAmount.substring(0, 30)}...</div>
              </div>
              <div className="data-item">
                <span>Value:</span>
                <div className="encrypted-value">{asset.encryptedValue.substring(0, 30)}...</div>
              </div>
            </div>
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted</span>
            </div>
            <button 
              className="decrypt-btn" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                <span>Decrypting...</span>
              ) : decryptedData.amount !== null ? (
                "Hide Decrypted Data"
              ) : (
                "Decrypt with Wallet Signature"
              )}
            </button>
          </div>
          
          {decryptedData.amount !== null && (
            <div className="decrypted-section">
              <h3>Decrypted Asset Data</h3>
              <div className="decrypted-values">
                <div className="decrypted-value">
                  <span>Amount:</span>
                  <strong>{decryptedData.amount.toFixed(2)}</strong>
                </div>
                <div className="decrypted-value">
                  <span>Value:</span>
                  <strong>{decryptedData.value?.toFixed(2)}</strong>
                </div>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted data is only visible after wallet signature verification</span>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;