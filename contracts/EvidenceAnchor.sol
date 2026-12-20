// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title EvidenceAnchor
/// @notice Anchors EgressProof routing and integrity report hashes on BNB Chain.
///         Anyone can verify a report by hashing it and comparing with the anchored value.
contract EvidenceAnchor {
    struct Anchor {
        address reporter;
        uint64 anchoredAt;
        bytes32 reportHash;
    }

    Anchor[] public anchors;

    event ReportAnchored(uint256 indexed id, address indexed reporter, bytes32 reportHash, uint64 anchoredAt);

    function anchorReport(bytes32 reportHash) external returns (uint256 id) {
        require(reportHash != bytes32(0), "empty hash");
        id = anchors.length;
        anchors.push(Anchor({reporter: msg.sender, anchoredAt: uint64(block.timestamp), reportHash: reportHash}));
        emit ReportAnchored(id, msg.sender, reportHash, uint64(block.timestamp));
    }

    function anchorCount() external view returns (uint256) {
        return anchors.length;
    }

    function verify(uint256 id, bytes32 reportHash) external view returns (bool) {
        if (id >= anchors.length) return false;
        return anchors[id].reportHash == reportHash;
    }
}
