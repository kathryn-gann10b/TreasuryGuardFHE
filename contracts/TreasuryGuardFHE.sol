pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract TreasuryGuardFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public isProvider;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    mapping(uint256 => bool) public isBatchClosed;

    struct EncryptedAsset {
        euint32 encryptedAmount;
        euint32 encryptedRiskFactor;
    }
    mapping(uint256 => EncryptedAsset) public encryptedAssets; // batchId => EncryptedAsset

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event ContractPaused(address indexed account);
    event ContractUnpaused(address indexed account);
    event CooldownSecondsSet(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event AssetSubmitted(uint256 indexed batchId, address indexed provider);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalAmount, uint256 totalRiskFactor);

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchClosedOrInvalid();
    error ReplayDetected();
    error StateMismatch();
    error InvalidBatchId();
    error NotInitialized();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function addProvider(address provider) external onlyOwner {
        isProvider[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        isProvider[provider] = false;
        emit ProviderRemoved(provider);
    }

    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit ContractPaused(msg.sender);
    }

    function unpause() external onlyOwner {
        if (!paused) revert Paused(); // Already unpaused or not paused
        paused = false;
        emit ContractUnpaused(msg.sender);
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        emit CooldownSecondsSet(cooldownSeconds, newCooldownSeconds);
        cooldownSeconds = newCooldownSeconds;
    }

    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        isBatchClosed[currentBatchId] = false;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch(uint256 batchId) external onlyOwner whenNotPaused {
        if (batchId == 0 || batchId > currentBatchId || isBatchClosed[batchId]) revert InvalidBatchId();
        isBatchClosed[batchId] = true;
        emit BatchClosed(batchId);
    }

    function submitAssetData(
        uint256 batchId,
        euint32 encryptedAmount,
        euint32 encryptedRiskFactor
    ) external onlyProvider whenNotPaused {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) revert CooldownActive();
        if (batchId == 0 || batchId > currentBatchId || isBatchClosed[batchId]) revert BatchClosedOrInvalid();

        _initIfNeeded(encryptedAmount);
        _initIfNeeded(encryptedRiskFactor);

        encryptedAssets[batchId] = EncryptedAsset(encryptedAmount, encryptedRiskFactor);
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit AssetSubmitted(batchId, msg.sender);
    }

    function requestTreasuryReport(uint256 batchId) external onlyOwner whenNotPaused {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) revert CooldownActive();
        if (batchId == 0 || batchId > currentBatchId || !isBatchClosed[batchId]) revert InvalidBatchId(); // Must be closed

        EncryptedAsset storage asset = encryptedAssets[batchId];
        _requireInitialized(asset.encryptedAmount);
        _requireInitialized(asset.encryptedRiskFactor);

        euint32 memory totalEncryptedAmount = asset.encryptedAmount;
        euint32 memory totalEncryptedRiskFactor = asset.encryptedRiskFactor;

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = totalEncryptedAmount.toBytes32();
        cts[1] = totalEncryptedRiskFactor.toBytes32();

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext(batchId, stateHash, false);
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, batchId);
    }

    function myCallback(uint256 requestId, bytes memory cleartexts, bytes memory proof) public {
        if (decryptionContexts[requestId].processed) revert ReplayDetected();
        if (decryptionContexts[requestId].batchId == 0) revert InvalidBatchId(); // Should not happen if requestId is valid

        // Rebuild cts from current contract storage in the exact same order
        uint256 batchId = decryptionContexts[requestId].batchId;
        EncryptedAsset storage asset = encryptedAssets[batchId];
        bytes32[] memory cts = new bytes32[](2);
        cts[0] = asset.encryptedAmount.toBytes32();
        cts[1] = asset.encryptedRiskFactor.toBytes32();

        // State Verification: Ensure the ciphertexts haven't changed since the request
        bytes32 currentHash = _hashCiphertexts(cts);
        if (currentHash != decryptionContexts[requestId].stateHash) revert StateMismatch();

        // Proof Verification
        FHE.checkSignatures(requestId, cleartexts, proof);

        // Decode & Finalize
        uint256 totalAmount = abi.decode(cleartexts, (uint256));
        cleartexts = cleartexts[32:]; // Advance slice
        uint256 totalRiskFactor = abi.decode(cleartexts, (uint256));

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, batchId, totalAmount, totalRiskFactor);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 cipher) internal {
        if (!FHE.isInitialized(cipher)) cipher = FHE.asEuint32(0);
    }

    function _requireInitialized(euint32 cipher) internal pure {
        if (!FHE.isInitialized(cipher)) revert NotInitialized();
    }
}